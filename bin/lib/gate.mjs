/**
 * The policy gate. ONE implementation, shared by every caller.
 *
 * `exmem-validate` runs it to report a decision, `exmem push` runs it to route
 * a finding, and `exmem-index` runs it to explain why something is sitting in
 * _pending/. If those disagreed, the dashboard would show a different reason
 * than the one that actually held the finding back.
 *
 * Decisions:
 *   push    -> findings/<Y>/<M>/<D>/
 *   stage   -> _pending/, needs human approval
 *   reject  -> refused; only an audit record is kept, never the content
 */

export const POLICY = [
  {
    id: "tlp-red",
    decision: "reject",
    rule: "tlp: red",
    reason: "TLP:RED never enters the shared store",
    test: d => d.tlp === "red",
  },
  {
    id: "no-evidence",
    decision: "reject",
    rule: "sources: empty",
    reason: "No tool evidence — anti-hallucination gate",
    test: d => !(d.sources || []).length,
  },
  {
    id: "manual-high",
    decision: "stage",
    rule: "sources_all: manual, confidence: high",
    reason: "High confidence with no tool corroboration",
    test: d => (d.sources || []).every(s => s?.tool === "manual") && d.confidence === "high",
  },
];

export function gateDecision(data) {
  for (const rule of POLICY) {
    if (rule.test(data)) {
      return { decision: rule.decision, rule: rule.rule, reason: rule.reason, id: rule.id };
    }
  }
  return { decision: "push", rule: "default", reason: "", id: "default" };
}
