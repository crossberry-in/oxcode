import { type ReactNode } from "react";
import { ActivityIndicator, Text, TextInput, TouchableOpacity, View, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";
import { JOB_COLORS } from "@/screens/ScheduledJobs/components";
import { MONO_FONT } from "@/components/Code";

export { ActionButton, Card, NoticeBanner, SectionLabel, formatRelativeTime, JOB_COLORS as COLORS } from "@/screens/ScheduledJobs/components";

/** Tabs at the top of the Code screen */
export function TabBar<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; icon: ReactNode }[]; value: T; onChange: (id: T) => void }) {
    return (
        <View className="flex flex-row" style={{ backgroundColor: JOB_COLORS.card, borderRadius: 10, padding: 4, gap: 4, marginHorizontal: 8, marginBottom: 12 }}>
            {tabs.map((tab) => {
                const active = tab.id === value;
                return (
                    <TouchableOpacity
                        key={tab.id}
                        onPress={() => onChange(tab.id)}
                        activeOpacity={0.8}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                        className="flex-1 flex flex-row items-center justify-center"
                        style={{ gap: 6, paddingVertical: 8, borderRadius: 8, backgroundColor: active ? JOB_COLORS.chip : 'transparent' }}
                    >
                        {tab.icon}
                        <Text numberOfLines={1} style={{ color: active ? '#FFF' : JOB_COLORS.muted, fontSize: 13, fontWeight: active ? '600' : '400' }}>{tab.label}</Text>
                    </TouchableOpacity>
                );
            })}
        </View>
    );
}

export function Field({ label, help, mono, style, ...props }: TextInputProps & { label?: string; help?: string; mono?: boolean }) {
    return (
        <View style={{ gap: 6 }}>
            {!!label && <Text style={{ color: JOB_COLORS.muted }} className="text-sm">{label}</Text>}
            <TextInput
                placeholderTextColor="#6B6B6E"
                autoCapitalize="none"
                autoCorrect={false}
                {...props}
                style={[{ backgroundColor: JOB_COLORS.row, color: '#FFF', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, fontFamily: mono ? MONO_FONT : undefined }, style]}
            />
            {!!help && <Text style={{ color: JOB_COLORS.muted }} className="text-xs">{help}</Text>}
        </View>
    );
}

/** Small rounded icon + label button used in toolbars */
export function ToolButton({ label, icon, onPress, disabled, loading, tone = 'default', style }: {
    label?: string;
    icon?: ReactNode;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
    tone?: 'default' | 'accent' | 'danger';
    style?: StyleProp<ViewStyle>;
}) {
    const color = tone === 'accent' ? JOB_COLORS.accent : tone === 'danger' ? JOB_COLORS.danger : '#FFF';
    return (
        <TouchableOpacity
            onPress={onPress}
            disabled={disabled || loading}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={label}
            className="flex flex-row items-center justify-center"
            style={[{ backgroundColor: JOB_COLORS.row, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, gap: 6, opacity: disabled ? 0.4 : 1 }, style]}
        >
            {loading ? <ActivityIndicator size="small" color={color} /> : icon}
            {!!label && <Text style={{ color, fontSize: 13, fontWeight: '500' }}>{label}</Text>}
        </TouchableOpacity>
    );
}

export function ListRow({ icon, title, subtitle, trailing, onPress, onLongPress, last, mono }: {
    icon?: ReactNode;
    title: string;
    subtitle?: string | null;
    trailing?: ReactNode;
    onPress?: () => void;
    onLongPress?: () => void;
    last?: boolean;
    mono?: boolean;
}) {
    return (
        <TouchableOpacity
            onPress={onPress}
            onLongPress={onLongPress}
            disabled={!onPress && !onLongPress}
            activeOpacity={0.7}
            className="flex flex-row items-center"
            style={{ gap: 12, paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderColor: 'rgba(255,255,255,0.06)' }}
        >
            {icon}
            <View className="flex-1" style={{ minWidth: 0, gap: 2 }}>
                <Text numberOfLines={1} ellipsizeMode="middle" style={{ color: '#FFF', fontSize: 14, fontFamily: mono ? MONO_FONT : undefined }}>{title}</Text>
                {!!subtitle && <Text numberOfLines={1} style={{ color: JOB_COLORS.muted, fontSize: 12 }}>{subtitle}</Text>}
            </View>
            {trailing}
        </TouchableOpacity>
    );
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body?: string; action?: ReactNode }) {
    return (
        <View className="items-center" style={{ paddingVertical: 40, paddingHorizontal: 20, gap: 10 }}>
            {icon}
            <Text style={{ color: '#FFF', fontSize: 16, fontWeight: '500', textAlign: 'center' }}>{title}</Text>
            {!!body && <Text style={{ color: JOB_COLORS.muted, fontSize: 13, textAlign: 'center', lineHeight: 19 }}>{body}</Text>}
            {action}
        </View>
    );
}

export function Loading() {
    return (
        <View className="items-center" style={{ paddingVertical: 40 }}>
            <ActivityIndicator size="large" color="#FFF" />
        </View>
    );
}

/** Sub-page header inside a tab: back arrow + title + optional actions */
export function SubHeader({ title, subtitle, onBack, right, backLabel }: { title: string; subtitle?: string; onBack?: () => void; right?: ReactNode; backLabel: string }) {
    return (
        <View className="flex flex-row items-center" style={{ gap: 10, paddingHorizontal: 8, paddingBottom: 10 }}>
            {onBack && (
                <TouchableOpacity onPress={onBack} hitSlop={10} accessibilityRole="button" accessibilityLabel={backLabel}>
                    <Text style={{ color: JOB_COLORS.accent, fontSize: 22, lineHeight: 24 }}>‹</Text>
                </TouchableOpacity>
            )}
            <View className="flex-1" style={{ minWidth: 0 }}>
                <Text numberOfLines={1} ellipsizeMode="middle" style={{ color: '#FFF', fontSize: 15, fontWeight: '600', fontFamily: MONO_FONT }}>{title}</Text>
                {!!subtitle && <Text numberOfLines={1} style={{ color: JOB_COLORS.muted, fontSize: 12 }}>{subtitle}</Text>}
            </View>
            {right}
        </View>
    );
}

/** Coloured status dot */
export function Dot({ color, size = 8 }: { color: string; size?: number }) {
    return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

/**
 * Lets the active tab claim the hardware back button: the handler returns true when it closed a
 * sub-page, false to let the screen exit.
 */
export type BackHandlerRef = { current: (() => boolean) | null };
