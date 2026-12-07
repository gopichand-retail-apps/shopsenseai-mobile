export function nameSearchV1(name: string) {
  return name.normalize("NFC").toLowerCase().normalize("NFC")
}
