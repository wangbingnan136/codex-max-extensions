import { submit } from "./submit.mjs";

export default ({ plan, ticket }, context) =>
  submit({ kind: "exit", text: String(plan ?? ""), ticket }, context);
