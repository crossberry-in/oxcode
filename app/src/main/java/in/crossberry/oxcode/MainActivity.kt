package in.crossberry.oxcode

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Send
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val Ink = Color(0xFF101116)
private val Panel = Color(0xFF1A1C24)
private val Accent = Color(0xFF9B8CFF)

data class ChatMessage(val text: String, val fromUser: Boolean)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { OxCodeApp() }
    }
}

@Composable
fun OxCodeApp() {
    var prompt by remember { mutableStateOf("") }
    var modelReady by remember { mutableStateOf(false) }
    val messages = remember { mutableStateListOf<ChatMessage>() }

    MaterialTheme(
        colorScheme = darkColorScheme(
            background = Ink,
            surface = Panel,
            primary = Accent,
            onBackground = Color.White,
            onSurface = Color.White
        )
    ) {
        Scaffold(
            containerColor = Ink,
            topBar = {
                Row(
                    modifier = Modifier.fillMaxWidth().background(Panel).padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text("OxCode", fontSize = 22.sp, color = Color.White)
                        Text(
                            if (modelReady) "Local model selected" else "On-device AI",
                            color = Color.LightGray,
                            fontSize = 12.sp
                        )
                    }
                    TextButton(onClick = { modelReady = !modelReady }) {
                        Text(if (modelReady) "Model settings" else "Select model")
                    }
                }
            },
            bottomBar = {
                Row(
                    modifier = Modifier.fillMaxWidth().background(Panel).padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedTextField(
                        value = prompt,
                        onValueChange = { prompt = it },
                        modifier = Modifier.weight(1f),
                        placeholder = { Text("Message OxCode...") },
                        shape = RoundedCornerShape(24.dp),
                        maxLines = 4
                    )
                    Spacer(Modifier.width(8.dp))
                    IconButton(
                        onClick = {
                            val text = prompt.trim()
                            if (text.isNotEmpty()) {
                                messages.add(ChatMessage(text, true))
                                messages.add(
                                    ChatMessage(
                                        "Local model runtime is not connected yet. Add a GGUF model and the llama.cpp Android runtime to enable inference.",
                                        false
                                    )
                                )
                                prompt = ""
                            }
                        }
                    ) {
                        Icon(Icons.Default.Send, contentDescription = "Send", tint = Accent)
                    }
                }
            }
        ) { padding ->
            if (messages.isEmpty()) {
                Column(
                    modifier = Modifier.fillMaxSize().padding(padding).padding(24.dp),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text("◈", color = Accent, fontSize = 54.sp)
                    Spacer(Modifier.height(12.dp))
                    Text("Your AI. On your device.", fontSize = 23.sp, color = Color.White)
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Choose a local GGUF model to start chatting privately.",
                        color = Color.LightGray
                    )
                    Spacer(Modifier.height(20.dp))
                    Button(onClick = { modelReady = true }) {
                        Icon(Icons.Default.Add, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text("Set up local model")
                    }
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    items(messages) { message ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = if (message.fromUser) Arrangement.End else Arrangement.Start
                        ) {
                            Surface(
                                color = if (message.fromUser) Color(0xFF39324F) else Panel,
                                shape = RoundedCornerShape(18.dp),
                                modifier = Modifier.widthIn(max = 310.dp)
                            ) {
                                Text(message.text, modifier = Modifier.padding(14.dp), color = Color.White)
                            }
                        }
                    }
                }
            }
        }
    }
}
