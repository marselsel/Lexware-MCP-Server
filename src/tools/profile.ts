import type { McpServer } from "skybridge/server";
import type { LexwareClient } from "../lexware/client.js";
import { RO, text } from "./shared.js";

/** `get-profile`: organization profile. Also serves as an auth/connectivity smoke test. */
export function registerProfileTools(server: McpServer, client: LexwareClient): void {
  server.registerTool(
    {
      name: "get-profile",
      title: "Get organization profile",
      description:
        "Get the connected Lexware organization's profile: companyName, taxType (net, gross, vatfree), " +
        "smallBusiness (Kleinunternehmer: no VAT on documents), distanceSalesPrinciple (ORIGIN or DESTINATION; " +
        "absent until set) and businessFeatures (INVOICING; INVOICING_PRO, which English documents, foreign " +
        "recipients, XRechnung and print layouts need; BOOKKEEPING). Read it before creating documents that " +
        "depend on these settings. Also a quick check that the connection works.",
      annotations: RO,
    },
    async () => {
      const profile = await client.get<Record<string, unknown>>("/v1/profile");
      const name = (profile.companyName as string) ?? "(unknown)";
      return {
        structuredContent: profile,
        content: text(`Connected to Lexware organization: ${name}.`),
      };
    },
  );
}
