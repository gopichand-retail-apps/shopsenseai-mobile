import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
} from "@react-navigation/native"
import { createNativeStackNavigator } from "@react-navigation/native-stack"
import {
  Component,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react"
import { AppState, StatusBar } from "react-native"
import { SafeAreaProvider } from "react-native-safe-area-context"
import type { IdentityProvider } from "../shared/federation"
import { api, CatalogError } from "./api"
import { t } from "./content"
import { LocationsScreen, SignInScreen } from "./features/access"
import { CreateScreen } from "./features/create"
import { ProductScreen, SearchScreen } from "./features/discovery"
import type { Routes } from "./navigation"
import { secure } from "./platform/secure"
import { workforce } from "./platform/workforce"
import { federation, origin } from "./profile"
import { type Session, SessionContext } from "./session"
import { Action, Loading, Note, Page, useColors } from "./ui"

const Stack = createNativeStackNavigator<Routes>()

class ScreenBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? (
      <Page>
        <Note warning>{t("app.unexpected")}</Note>
        <Action
          label={t("app.reload")}
          onPress={() => this.setState({ failed: false })}
        />
      </Page>
    ) : (
      this.props.children
    )
  }
}

function Workspace() {
  const colors = useColors()
  const [session, setSession] = useState<Session | null>(null)
  const [phase, setPhase] = useState<"load" | "ready" | "offline" | "signout">(
    "load",
  )
  const sessionVersion = useRef(0)
  const validSession = useRef<Session | null>(null)
  const resumeRequest = useRef<AbortController | null>(null)
  const signingOut = useRef(false)

  const applySession = useCallback((next: Session | null) => {
    validSession.current = next
    setSession(next)
  }, [])

  const clearSession = useCallback(
    async (revoke?: string) => {
      if (signingOut.current) return
      signingOut.current = true
      sessionVersion.current += 1
      resumeRequest.current?.abort()
      applySession(null)
      setPhase("load")
      const revokeSession = federation ? workforce.revoke : api.logout
      if (revoke) void revokeSession(revoke).catch(() => undefined)
      try {
        // The credential and the pending command have independent lifetimes.
        if (federation) await workforce.forget()
        else await secure.forgetToken()
        setPhase("ready")
      } catch {
        setPhase("signout")
      } finally {
        signingOut.current = false
      }
    },
    [applySession],
  )

  const expire = useCallback(
    (token: string) => {
      if (validSession.current?.token === token) void clearSession()
    },
    [clearSession],
  )

  const canWrite = useCallback(
    (token: string, locationId: string) =>
      validSession.current?.token === token &&
      validSession.current.actor.locations.some(
        (site) => site.id === locationId && site.role === "steward",
      ),
    [],
  )

  const resume = useCallback(async () => {
    if (signingOut.current) return
    resumeRequest.current?.abort()
    const controller = new AbortController()
    resumeRequest.current = controller
    const version = sessionVersion.current
    const current = () =>
      version === sessionVersion.current && !controller.signal.aborted
    try {
      const hosted = federation ? await workforce.access() : undefined
      const token = federation ? hosted?.access_token : await secure.token()
      if (!current()) return
      if (token) {
        const actor = await api.me(token, controller.signal)
        if (current())
          applySession({
            actor,
            token,
            expiresAt: hosted && hosted.expires_at * 1000,
          })
      } else {
        applySession(null)
      }
      if (current()) setPhase("ready")
    } catch (err) {
      if (!current()) return
      if (err instanceof CatalogError && err.code === "unauthenticated")
        await clearSession()
      else {
        applySession(null)
        setPhase("offline")
      }
    } finally {
      if (resumeRequest.current === controller) resumeRequest.current = null
    }
  }, [applySession, clearSession])

  const deny = useCallback(
    (token: string, locationId: string) => {
      const current = validSession.current
      if (!current || current.token !== token) return
      applySession({
        ...current,
        actor: {
          ...current.actor,
          locations: current.actor.locations.filter(
            (site) => site.id !== locationId,
          ),
        },
      })
      void resume()
    },
    [applySession, resume],
  )

  useEffect(() => {
    if (!origin) return
    void resume()
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active" && (validSession.current || resumeRequest.current))
        void resume()
    })
    return () => {
      listener.remove()
      resumeRequest.current?.abort()
    }
  }, [resume])

  useEffect(() => {
    if (!session?.expiresAt) return
    const timer = setTimeout(
      () => void resume(),
      Math.max(0, session.expiresAt - Date.now() - 25_000),
    )
    return () => clearTimeout(timer)
  }, [resume, session?.expiresAt])

  async function login(username: string, password: string) {
    sessionVersion.current += 1
    resumeRequest.current?.abort()
    const { token, ...actor } = await api.login({ username, password })
    await secure.saveToken(token)
    applySession({ actor, token })
  }

  async function loginProvider(provider: IdentityProvider) {
    sessionVersion.current += 1
    resumeRequest.current?.abort()
    const session = await workforce.signIn(provider)
    if (!session) return
    try {
      const actor = await api.me(session.access_token)
      await workforce.accept(session)
      applySession({
        actor,
        token: session.access_token,
        expiresAt: session.expires_at * 1000,
      })
    } catch (error) {
      void workforce.revoke(session.access_token).catch(() => undefined)
      throw error
    }
  }

  async function logout() {
    await clearSession(validSession.current?.token)
  }

  if (!origin)
    return (
      <Page>
        <Note warning>{t("app.unavailable")}</Note>
      </Page>
    )
  if (phase === "signout")
    return (
      <Page>
        <Note warning>{t("auth.signoutRetry")}</Note>
        <Action label={t("common.retry")} onPress={() => void clearSession()} />
      </Page>
    )
  if (phase === "load")
    return (
      <Page>
        <Loading />
      </Page>
    )
  if (phase === "offline")
    return (
      <Page>
        <Note warning>{t("common.network")}</Note>
        <Action
          label={t("common.retry")}
          onPress={() => {
            setPhase("load")
            void resume()
          }}
        />
        <Action
          outline
          label={t("auth.logout")}
          onPress={() => void clearSession()}
        />
      </Page>
    )

  const base = colors.dark ? DarkTheme : DefaultTheme
  const theme = {
    ...base,
    colors: {
      ...base.colors,
      primary: colors.accent,
      text: colors.ink,
      background: colors.paper,
      card: colors.surface,
      border: colors.border,
    },
  }
  return (
    <SessionContext.Provider
      value={{ session, login, loginProvider, logout, expire, deny, canWrite }}
    >
      <StatusBar barStyle={colors.dark ? "light-content" : "dark-content"} />
      <NavigationContainer theme={theme}>
        <Stack.Navigator
          screenOptions={{
            headerBackButtonDisplayMode: "minimal",
            headerShadowVisible: false,
          }}
        >
          {session ? (
            <Stack.Group navigationKey={session.actor.id}>
              <Stack.Screen
                name="Locations"
                component={LocationsScreen}
                options={{ title: t("app.name") }}
              />
              <Stack.Screen
                name="Search"
                component={SearchScreen}
                options={{ title: t("nav.search") }}
              />
              <Stack.Screen
                name="Product"
                component={ProductScreen}
                options={{ title: t("nav.product") }}
              />
              <Stack.Screen
                name="Create"
                component={CreateScreen}
                options={{ title: t("nav.add") }}
              />
            </Stack.Group>
          ) : (
            <Stack.Screen
              name="SignIn"
              component={SignInScreen}
              options={{ title: t("app.name") }}
            />
          )}
        </Stack.Navigator>
      </NavigationContainer>
    </SessionContext.Provider>
  )
}

export function App() {
  return (
    <SafeAreaProvider>
      <ScreenBoundary>
        <Workspace />
      </ScreenBoundary>
    </SafeAreaProvider>
  )
}
