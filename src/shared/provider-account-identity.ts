export function systemProviderAccountKey(email: string | null | undefined, scope?: string | null) {
  return email ? `system:${JSON.stringify([email.trim().toLowerCase(), scope ?? null])}` : null
}
