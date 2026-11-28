package `in`.crossberry.oxcode.shell

import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Runs shell commands for the OxCode coding agent and the in-app terminal.
 *
 * Commands run through Android's `/system/bin/sh` (toybox userland: ls, cat, grep, sed, find, ...)
 * inside the app sandbox - no root, no access outside what the app itself may touch. The working
 * directory defaults to the agent workspace (`files/workspace`).
 *
 * Every run is bounded: a timeout (process destroyed when it passes), an output cap that keeps the
 * head and tail of each stream, closed stdin, and `kill(id)` for cancellation. When `stream` is set,
 * output chunks are also emitted live as `OxShellOutput` events so the terminal can show progress.
 */
class ShellModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "OxShell"
        private const val EVENT_OUTPUT = "OxShellOutput"
        private const val DEFAULT_TIMEOUT_MS = 60_000L
        private const val MAX_TIMEOUT_MS = 15 * 60_000L
        private const val DEFAULT_MAX_OUTPUT = 64 * 1024
    }

    private val executor = Executors.newCachedThreadPool()
    private val running = ConcurrentHashMap<String, Process>()
    private val killRequested = ConcurrentHashMap.newKeySet<String>()

    override fun getName(): String = "OxShell"

    override fun getConstants(): MutableMap<String, Any> = hashMapOf(
        "workspaceDir" to workspaceDir().absolutePath,
        "shell" to "/system/bin/sh",
    )

    private fun workspaceDir(): File = File(reactContext.filesDir, "workspace").apply { mkdirs() }

    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Int) {}

    /**
     * options: { id, command, cwd?, timeoutMs?, maxOutputBytes?, stream?, env? }
     * resolves: { id, exitCode, stdout, stderr, durationMs, timedOut, killed, truncated }
     */
    @ReactMethod
    fun exec(options: ReadableMap, promise: Promise) {
        val id = if (options.hasKey("id")) options.getString("id") ?: "" else ""
        val command = if (options.hasKey("command")) options.getString("command") ?: "" else ""
        if (command.isBlank()) {
            promise.reject("E_EMPTY", "command is empty")
            return
        }
        val cwd = if (options.hasKey("cwd") && !options.isNull("cwd")) File(options.getString("cwd")!!) else workspaceDir()
        val timeoutMs = if (options.hasKey("timeoutMs")) options.getDouble("timeoutMs").toLong().coerceIn(1_000L, MAX_TIMEOUT_MS) else DEFAULT_TIMEOUT_MS
        val maxOutput = if (options.hasKey("maxOutputBytes")) options.getDouble("maxOutputBytes").toInt().coerceIn(1024, 4 * 1024 * 1024) else DEFAULT_MAX_OUTPUT
        val stream = options.hasKey("stream") && options.getBoolean("stream")
        val extraEnv = if (options.hasKey("env") && !options.isNull("env")) options.getMap("env")?.toHashMap() else null

        executor.execute {
            val started = System.currentTimeMillis()
            var process: Process? = null
            try {
                if (!cwd.isDirectory) {
                    promise.reject("E_CWD", "working directory does not exist: ${cwd.absolutePath}")
                    return@execute
                }
                val builder = ProcessBuilder("/system/bin/sh", "-c", command)
                    .directory(cwd)
                    .redirectErrorStream(false)
                val env = builder.environment()
                val tmp = File(reactContext.cacheDir, "shell-tmp").apply { mkdirs() }
                env["HOME"] = workspaceDir().absolutePath
                env["TMPDIR"] = tmp.absolutePath
                env["PWD"] = cwd.absolutePath
                env["TERM"] = "dumb"
                env["OXCODE_WORKSPACE"] = workspaceDir().absolutePath
                if (env["PATH"].isNullOrBlank()) env["PATH"] = "/system/bin:/system/xbin:/vendor/bin"
                extraEnv?.forEach { (key, value) -> if (value is String) env[key] = value }

                process = builder.start()
                if (id.isNotEmpty()) running[id] = process
                process.outputStream.close()

                val stdout = CappedBuffer(maxOutput)
                val stderr = CappedBuffer(maxOutput)
                val outThread = Thread { pump(process.inputStream, stdout, if (stream) id else null, "stdout") }
                val errThread = Thread { pump(process.errorStream, stderr, if (stream) id else null, "stderr") }
                outThread.start()
                errThread.start()

                val finished = process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)
                if (!finished) {
                    process.destroy()
                    if (!process.waitFor(2, TimeUnit.SECONDS)) process.destroyForcibly()
                }
                outThread.join(3_000)
                errThread.join(3_000)
                val killed = id.isNotEmpty() && killRequested.remove(id)
                running.remove(id)

                val result = Arguments.createMap().apply {
                    putString("id", id)
                    putInt("exitCode", if (finished) process.exitValue() else -1)
                    putString("stdout", stdout.text())
                    putString("stderr", stderr.text())
                    putDouble("durationMs", (System.currentTimeMillis() - started).toDouble())
                    putBoolean("timedOut", !finished)
                    putBoolean("killed", killed)
                    putBoolean("truncated", stdout.truncated || stderr.truncated)
                }
                promise.resolve(result)
            } catch (error: Throwable) {
                Log.e(TAG, "exec failed", error)
                running.remove(id)
                process?.destroyForcibly()
                promise.reject("E_EXEC", error.message ?: error.toString(), error)
            }
        }
    }

    /** Stop a running command started with the same id. Resolves whether anything was running. */
    @ReactMethod
    fun kill(id: String, promise: Promise) {
        val process = running.remove(id)
        if (process != null) killRequested.add(id)
        if (process == null) {
            promise.resolve(false)
            return
        }
        process.destroy()
        executor.execute {
            try {
                if (!process.waitFor(2, TimeUnit.SECONDS)) process.destroyForcibly()
            } catch (_: Throwable) {
                process.destroyForcibly()
            }
        }
        promise.resolve(true)
    }

    private fun pump(input: InputStream, sink: CappedBuffer, streamId: String?, streamName: String) {
        val buffer = ByteArray(8192)
        try {
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                sink.write(buffer, read)
                if (streamId != null) emitChunk(streamId, streamName, String(buffer, 0, read, Charsets.UTF_8))
            }
        } catch (_: Throwable) {
            // Stream closed when the process was destroyed - nothing to do
        } finally {
            try { input.close() } catch (_: Throwable) {}
        }
    }

    private fun emitChunk(id: String, stream: String, chunk: String) {
        try {
            val params = Arguments.createMap().apply {
                putString("id", id)
                putString("stream", stream)
                putString("chunk", chunk)
            }
            reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(EVENT_OUTPUT, params)
        } catch (error: Throwable) {
            Log.w(TAG, "could not emit output chunk", error)
        }
    }

    override fun invalidate() {
        running.values.forEach { it.destroyForcibly() }
        running.clear()
        executor.shutdownNow()
        super.invalidate()
    }

    /** Keeps the first and last `limit / 2` bytes of a stream so huge output cannot exhaust memory */
    private class CappedBuffer(limit: Int) {
        private val half = limit / 2
        private val head = ByteArray(half)
        private var headSize = 0
        private val ring = ByteArray(half)
        private var ringStart = 0
        private var ringSize = 0
        var truncated = false
            private set

        @Synchronized
        fun write(bytes: ByteArray, length: Int) {
            var offset = 0
            if (headSize < half) {
                val take = minOf(half - headSize, length)
                System.arraycopy(bytes, 0, head, headSize, take)
                headSize += take
                offset = take
            }
            while (offset < length) {
                val end = (ringStart + ringSize) % half
                ring[end] = bytes[offset]
                if (ringSize < half) ringSize++ else { ringStart = (ringStart + 1) % half; truncated = true }
                offset++
            }
        }

        @Synchronized
        fun text(): String {
            val headText = String(head, 0, headSize, Charsets.UTF_8)
            val tailBytes = ByteArray(ringSize) { ring[(ringStart + it) % half] }
            val tailText = String(tailBytes, Charsets.UTF_8)
            return if (truncated) "$headText\n... [output truncated by OxCode] ...\n$tailText" else headText + tailText
        }
    }
}
