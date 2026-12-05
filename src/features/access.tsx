import { useRef, useState } from "react"
import { View } from "react-native"
import { signIn } from "../../shared/contracts"
import type { IdentityProvider } from "../../shared/federation"
import { CatalogError } from "../api"
import { type CopyKey, t } from "../content"
import type { Screen } from "../navigation"
import { federation, profile } from "../profile"
import { useSession } from "../session"
import {
  Action,
  Copy,
  errorText,
  Field,
  layout,
  Note,
  Page,
  Panel,
} from "../ui"

const profileLabel =
  profile === "development"
    ? "app.local"
    : profile === "staging"
      ? "app.staging"
      : "app.release"

const providerLabels = {
  google: "auth.google",
  azure: "auth.azure",
  apple: "auth.apple",
  facebook: "auth.facebook",
} satisfies Record<IdentityProvider, CopyKey>

export function SignInScreen() {
  const { login, loginProvider } = useSession()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<CopyKey>()
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)

  async function submit() {
    if (saving.current) return
    const input = signIn.safeParse({ username, password })
    if (!input.success) return setError("auth.invalid")
    saving.current = true
    setError(undefined)
    setBusy(true)
    try {
      await login(input.data.username, input.data.password)
    } catch (err) {
      setError(errorText(err, true))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  async function openProvider(provider: IdentityProvider) {
    if (saving.current) return
    saving.current = true
    setBusy(true)
    setError(undefined)
    try {
      await loginProvider(provider)
    } catch (err) {
      setError(
        err instanceof CatalogError && err.code === "unauthenticated"
          ? "auth.providerDenied"
          : errorText(err),
      )
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <Page>
      <Panel accent>
        <Copy kind="meta">{t(profileLabel)}</Copy>
        <Copy kind="title">{t("auth.title")}</Copy>
        <Copy>{t("auth.description")}</Copy>
      </Panel>
      <View style={layout.stack}>
        {federation ? (
          <>
            {federation.providers.map((provider) => (
              <Action
                key={provider}
                label={t(providerLabels[provider])}
                disabled={busy}
                onPress={() => void openProvider(provider)}
              />
            ))}
            {busy && <Note>{t("common.loading")}</Note>}
            {error && <Note warning>{t(error)}</Note>}
          </>
        ) : (
          <>
            <Field
              label={t("auth.username")}
              value={username}
              maxLength={48}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              editable={!busy}
            />
            <Field
              label={t("auth.password")}
              value={password}
              maxLength={128}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="current-password"
              onSubmitEditing={submit}
              editable={!busy}
            />
            {error && <Note warning>{t(error)}</Note>}
            <Action
              label={t(busy ? "common.loading" : "auth.submit")}
              onPress={submit}
              disabled={busy}
            />
          </>
        )}
      </View>
    </Page>
  )
}

export function LocationsScreen({ navigation }: Screen<"Locations">) {
  const { session, logout } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<CopyKey>()
  if (!session) return null
  async function signOut() {
    setBusy(true)
    try {
      await logout()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Page>
      <View style={layout.tight}>
        <Copy kind="meta">{t(profileLabel)}</Copy>
        <Copy kind="title">{t("nav.locations")}</Copy>
        <Copy>{session.actor.username}</Copy>
      </View>
      {session.actor.locations.length === 0 && (
        <Note>{t("auth.noLocations")}</Note>
      )}
      {session.actor.locations.map((site) => (
        <Action
          key={site.id}
          label={site.name}
          disabled={busy}
          onPress={() => navigation.navigate("Search", { locationId: site.id })}
        />
      ))}
      {error && <Note warning>{t(error)}</Note>}
      <Action
        outline
        label={t("auth.logout")}
        onPress={signOut}
        disabled={busy}
      />
    </Page>
  )
}
