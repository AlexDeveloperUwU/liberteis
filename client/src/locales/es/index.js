import { buildMessages } from "../messages.js";

export default buildMessages(import.meta.glob("./**/*.json", { eager: true, import: "default" }));
