export function formatBankBalance(balance: string): string {
  const [integer, fraction] = balance.split('.');
  if (/e/i.test(balance)) return balance;
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const decimal = fraction?.replace(/0+$/, '');
  return decimal ? grouped + '.' + decimal : grouped;
}
