/** The separate boxes the client ticks before accepting (spec: "What the client does"). */
export type Statement = { key: string; text: string };

export function acceptanceStatements(moneyBack: boolean): Statement[] {
  const list: Statement[] = [
    { key: "payment_schedule", text: "I agree to the fee and the payment schedule, including the due dates." },
    { key: "early_exit", text: "I understand the early exit terms, including any exit fee." },
  ];
  if (moneyBack) {
    list.push({
      key: "money_back",
      text: "I understand the money-back conditions, including that they apply only if every condition in the agreement is met.",
    });
  }
  list.push(
    { key: "personal_data", text: "I agree to Grow Spark using my personal and business data as described in the agreement." },
    { key: "full_agreement", text: "I have read the full agreement and agree to all of it." },
  );
  return list;
}
