export type Member = { id: string; name: string };
export type Expense = { id: string; description: string; amount: number; paidBy: string; splitWith: string[]; payment: boolean; date: string; deleted?: boolean };
export type Group = { id: string; name: string; members: Member[]; expenses: Expense[] };

// All amounts are integer cents.
const numbers = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const format = (cents: number) => numbers.format(cents / 100);

// commas are optional; the last group needs three digits, so "12,50" is not read as 1250
export const parseAmount = (input: string) =>
  /^(\d+|\d{1,3}(,\d{2,3})*,\d{3})(\.\d{1,2})?$/.test(input.trim()) ? Math.round(Number(input.replaceAll(',', '')) * 100) : 0;

/** Positive: the group owes this member. Negative: the member owes. Always sums to zero. */
export function balances({ members, expenses }: Group): Map<string, number> {
  const result = new Map(members.map((m) => [m.id, 0]));
  const add = (id: string, cents: number) => result.set(id, result.get(id)! + cents);
  for (const { amount, paidBy, splitWith, deleted } of expenses) {
    if (deleted) continue;
    add(paidBy, amount);
    // leftover cents go to the first people in the list
    splitWith.forEach((id, i) => add(id, -(Math.floor(amount / splitWith.length) + (i < amount % splitWith.length ? 1 : 0))));
  }
  return result;
}

/** Payments that bring every balance to zero, largest debtor paying largest creditor first. */
export function settle(balance: Map<string, number>): { from: string; to: string; amount: number }[] {
  const left = new Map(balance);
  const payments = [];
  for (;;) {
    const sorted = [...left].sort((a, b) => a[1] - b[1]);
    const [from, debt] = sorted[0] ?? ['', 0];
    const [to, credit] = sorted.at(-1) ?? ['', 0];
    const amount = Math.min(-debt, credit);
    if (amount <= 0) return payments;
    left.set(from, debt + amount).set(to, credit - amount);
    payments.push({ from, to, amount });
  }
}
