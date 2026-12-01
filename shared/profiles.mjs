export const rehearsalOrigin = "https://10.0.2.2:58443"
export const developmentOrigin = "http://127.0.0.1:5771"

/** @param {string | undefined} profile */
export function selectProfile(profile) {
  switch (profile) {
    case "development":
    case "staging":
    case "release":
    case "rehearsal":
      return profile
    default:
      return undefined
  }
}

/**
 * @param {ReturnType<typeof selectProfile>} profile
 * @param {string | undefined} value
 */
export function apiOrigin(profile, value) {
  if (profile === "development") {
    const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(
      value ?? developmentOrigin,
    )
    const port = Number(match?.[1])
    return port <= 65535 ? `http://127.0.0.1:${port}` : undefined
  }
  if (profile === "rehearsal")
    return value === rehearsalOrigin ? value : undefined
  if (!profile || !value || value.length > 262) return undefined
  const match = /^https:\/\/([a-z0-9.-]+)\/?$/i.exec(value)
  const hostname = match?.[1]?.toLowerCase()
  if (!hostname) return undefined
  const labels = hostname.split(".")
  if (
    labels.length < 2 ||
    !/^[a-z][a-z0-9-]*$/.test(labels.at(-1) ?? "") ||
    /\.(localhost|local|internal|lan|home|test|invalid|example|onion)$/.test(
      hostname,
    ) ||
    !labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    )
  )
    return undefined
  return `https://${hostname}`
}
