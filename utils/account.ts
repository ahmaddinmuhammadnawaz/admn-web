export type AccountBalanceLike = {
  balance?: number | string | null
} | null | undefined

/**
 * Returns true only when an account's balance is 0 (settled),
 * accounting safely for numeric/decimal precision (to 2 decimal places).
 */
export function isAccountSettled(account: AccountBalanceLike): boolean {
  if (!account || account.balance === null || account.balance === undefined) {
    return false
  }

  if (typeof account.balance === 'string' && account.balance.trim() === '') {
    return false
  }

  const numericBalance =
    typeof account.balance === 'number'
      ? account.balance
      : Number(account.balance)

  if (!Number.isFinite(numericBalance)) {
    return false
  }

  return Math.round(numericBalance * 100) === 0
}
