import type { ComponentRef, ReactNode } from "react"
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  useColorScheme,
  View,
} from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { CatalogError } from "./api"
import { type CopyKey, t } from "./content"

export function useColors() {
  const dark = useColorScheme() === "dark"
  return dark
    ? {
        dark,
        paper: "#101D17",
        surface: "#1A2C23",
        ink: "#EDF8F1",
        muted: "#B6CCBE",
        border: "#61806C",
        accent: "#9CDBC0",
        onAccent: "#13291E",
        tint: "#20392D",
        alert: "#FFD0BF",
        alertBg: "#462D25",
      }
    : {
        dark,
        paper: "#F7FAF5",
        surface: "#FFFFFF",
        ink: "#14271D",
        muted: "#486354",
        border: "#799483",
        accent: "#176047",
        onAccent: "#FFFFFF",
        tint: "#E1F1E7",
        alert: "#7C2A1A",
        alertBg: "#FAE7DF",
      }
}

export const layout = StyleSheet.create({
  stack: { gap: 16 },
  tight: { gap: 8 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  grow: { flex: 1, minWidth: 0 },
})

const styles = StyleSheet.create({
  body: { fontSize: 16, lineHeight: 23 },
  meta: { fontSize: 14, lineHeight: 19 },
  title: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: "700",
    letterSpacing: -0.7,
  },
  heading: { fontSize: 22, lineHeight: 28, fontWeight: "700" },
  label: { fontSize: 16, lineHeight: 21, fontWeight: "600" },
})

export function Copy({
  children,
  kind = "body",
}: {
  children: ReactNode
  kind?: keyof typeof styles
}) {
  const colors = useColors()
  return (
    <Text
      accessibilityRole={
        kind === "heading" || kind === "title" ? "header" : undefined
      }
      style={[
        styles[kind],
        { color: kind === "meta" ? colors.muted : colors.ink },
      ]}
    >
      {children}
    </Text>
  )
}

export function Page({ children }: { children: ReactNode }) {
  const { paper } = useColors()
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: paper }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{
        alignItems: "center",
        paddingStart: Math.max(16, insets.left),
        paddingEnd: Math.max(16, insets.right),
        paddingBottom: insets.bottom + 24,
        paddingTop: 20,
      }}
    >
      <View style={{ gap: 24, width: "100%", maxWidth: 936 }}>{children}</View>
    </ScrollView>
  )
}

export function Panel({
  children,
  accent = false,
}: {
  children: ReactNode
  accent?: boolean
}) {
  const colors = useColors()
  return (
    <View
      style={{
        gap: 12,
        padding: 16,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: accent ? colors.tint : colors.surface,
      }}
    >
      {children}
    </View>
  )
}

export function Action({
  label,
  onPress,
  outline = false,
  disabled = false,
  selected,
}: {
  label: string
  onPress: () => void
  outline?: boolean
  disabled?: boolean
  selected?: boolean
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: 1.5,
        borderColor: colors.accent,
        backgroundColor: outline ? colors.surface : colors.accent,
        opacity: disabled || pressed ? 0.65 : 1,
      })}
    >
      <Text
        style={[
          styles.label,
          { color: outline ? colors.accent : colors.onAccent },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export function Field({
  label,
  fieldRef,
  invalid,
  ...props
}: TextInputProps & {
  label: string
  fieldRef?: React.Ref<ComponentRef<typeof TextInput>>
  invalid?: boolean
}) {
  const colors = useColors()
  return (
    <View style={{ gap: 4 }}>
      <Copy kind="label">{label}</Copy>
      <TextInput
        ref={fieldRef}
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        {...props}
        style={{
          minHeight: 50,
          paddingHorizontal: 12,
          paddingVertical: 8,
          fontSize: 16,
          borderRadius: 10,
          borderWidth: invalid ? 2 : 1,
          color: colors.ink,
          borderColor: invalid ? colors.alert : colors.border,
          backgroundColor: colors.surface,
        }}
      />
    </View>
  )
}

export function Note({
  children,
  warning = false,
}: {
  children: ReactNode
  warning?: boolean
}) {
  const colors = useColors()
  return (
    <View
      style={{
        padding: 12,
        borderRadius: 10,
        backgroundColor: warning ? colors.alertBg : colors.tint,
      }}
    >
      <Text
        accessibilityRole={warning ? "alert" : undefined}
        accessibilityLiveRegion={warning ? "assertive" : "polite"}
        style={[styles.body, { color: warning ? colors.alert : colors.ink }]}
      >
        {children}
      </Text>
    </View>
  )
}

export function Loading() {
  const colors = useColors()
  return (
    <View style={layout.row}>
      <ActivityIndicator color={colors.accent} />
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.body, { color: colors.ink }]}
      >
        {t("common.loading")}
      </Text>
    </View>
  )
}

export function errorText(err: unknown, signingIn = false): CopyKey {
  const code = err instanceof CatalogError ? err.code : "failed"
  switch (code) {
    case "unauthenticated":
      return signingIn ? "auth.invalid" : "auth.expired"
    case "denied":
      return "common.denied"
    case "missing":
      return "common.missing"
    case "duplicate":
      return "product.duplicate"
    case "stale":
      return "product.stale"
    case "network":
      return "common.network"
    case "invalid":
      return "common.invalid"
    case "rate":
      return "common.rate"
    default:
      return "common.failed"
  }
}
