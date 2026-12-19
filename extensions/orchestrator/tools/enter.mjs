import { submit } from "./submit.mjs";

export default ({ reason }, context) =>
  submit({ kind: "enter", text: String(reason ?? "") }, context);
