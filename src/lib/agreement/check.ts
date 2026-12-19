import { buildRenderInput } from "./context";
import { blocksToText, checkTemplate, findMoneyBackLeaks, renderAgreement, unfilledPlaceholders } from "./render";
import { sampleAgreementData } from "./sample";

/** Everything that must be fixed before a template version can be published. */
export function templatePublishProblems(body: string): string[] {
  const problems = checkTemplate(body).map((i) => i.message);
  for (const open of [false, true]) {
    const text = blocksToText(renderAgreement(body, buildRenderInput(sampleAgreementData(false, open)).input));
    for (const leak of findMoneyBackLeaks(text)) {
      problems.push(`With money-back off${open ? " (open-ended monthly)" : ""}, the agreement still mentions it: ${leak}`);
    }
    for (const p of unfilledPlaceholders(text)) problems.push(`Unknown placeholder {{${p}}}.`);
  }
  return [...new Set(problems)];
}
