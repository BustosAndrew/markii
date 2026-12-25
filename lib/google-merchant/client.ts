import "server-only";

import { createPrivateKey } from "node:crypto";
import type { productOffer } from "./offers";

/**
 * Google's Merchant API, v1 (§8). It replaced the Content API for Shopping,
 * which Google retired on 2026-08-18 and is switching off.
 */

export type ServiceAccount = { client_email: string; private_key: string };

/**
 * The two fields of a pasted key file that signing needs, and **nothing else**.
 *
 * The rest must never reach Google's auth library. Handed a whole credential,
 * it acts on the `type` inside: `external_account` names a file for it to read
 * and an address to send the contents to, so a pasted "key" could read this
 * server's own secrets. Found 2026-12-25, before anyone had connected Google.
 */
export function parseServiceAccount(json: string): ServiceAccount | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const { type, client_email, private_key } = (raw ?? {}) as Record<string, unknown>;
  if (type !== undefined && type !== "service_account") return null;
  if (typeof client_email !== "string" || !client_email.includes("@")) return null;
  if (typeof private_key !== "string") return null;
  try {
    createPrivateKey(private_key);
  } catch {
    return null;
  }
  return { client_email, private_key };
}

export const KEY_REFUSED = "Google did not accept the service account key. Create a new key in Google Cloud and connect again.";

export class GoogleRefusal extends Error {
  constructor(
    message: string,
    /** Null when Google did not answer. */
    readonly status: number | null,
  ) {
    super(message);
  }

  /** The merchant's Google Cloud project has not been registered with their Merchant Center account. */
  get unregistered(): boolean {
    return this.status === 401 && /not registered/i.test(this.message);
  }

  /** The key itself was turned down (revoked, or its account deleted). Google answers that with a 400 too. */
  get badKey(): boolean {
    return /^invalid_(grant|client)/.test(this.message);
  }

  /** Only this product was refused; the next may be fine. Anything else stops the run. */
  get aboutOneProduct(): boolean {
    if (this.badKey) return false;
    return this.status === 400 || this.status === 409 || this.status === 422;
  }
}

/** Google's own sentence, and never the error object: it carries the request's bearer token. */
function refusal(e: unknown): GoogleRefusal {
  const err = e as { status?: unknown; code?: unknown; message?: string; response?: { status?: number; data?: { error?: { message?: string } } } };
  const status = [err.response?.status, err.status, err.code].map(Number).find((n) => n >= 400 && n < 600) ?? null;
  const said = err.response?.data?.error?.message ?? err.message ?? "";
  return new GoogleRefusal(said.trim() || "Google did not answer.", status);
}

const DATA_SOURCE_NAME = "Markii";
/** One product is one request, so a slow one must not hold up the page. No retry: a stopped run can be continued. */
const REQUEST = { timeout: 20_000, retry: false };

export async function merchantClient(account: ServiceAccount, merchantId: string) {
  const { google } = await import("googleapis");
  const auth = new google.auth.JWT({
    email: account.client_email,
    key: account.private_key,
    scopes: ["https://www.googleapis.com/auth/content"],
  });
  const accounts = google.merchantapi({ version: "accounts_v1", auth });
  const sources = google.merchantapi({ version: "datasources_v1", auth });
  const products = google.merchantapi({ version: "products_v1", auth });
  const parent = `accounts/${merchantId}`;

  const ask = async <T>(call: () => Promise<{ data: T }>): Promise<T> => {
    try {
      return (await call()).data;
    } catch (e) {
      throw refusal(e);
    }
  };

  return {
    /** Whether these credentials reach this account at all. */
    async check() {
      await ask(() => accounts.accounts.get({ name: parent }, REQUEST));
    },

    /** Google requires this once per Google Cloud project. The email is where it sends notices about the API. */
    async register(developerEmail: string) {
      await ask(() =>
        accounts.accounts.developerRegistration.registerGcp(
          { name: `${parent}/developerRegistration`, requestBody: { developerEmail } },
          REQUEST,
        ),
      );
    },

    /**
     * The place in Merchant Center Markii's products go, made the first time.
     * No language or label of its own, so stores in different languages share it.
     */
    async dataSource(country: string): Promise<string> {
      let pageToken: string | undefined;
      do {
        const page = await ask(() => sources.accounts.dataSources.list({ parent, pageSize: 100, pageToken }, REQUEST));
        const ours = page.dataSources?.find(
          (s) => s.displayName === DATA_SOURCE_NAME && s.input === "API" && s.primaryProductDataSource && !s.primaryProductDataSource.feedLabel,
        );
        if (ours?.name) {
          const name = ours.name;
          if (ours.primaryProductDataSource?.countries?.join() !== country) {
            await ask(() =>
              sources.accounts.dataSources.patch(
                { name, updateMask: "primaryProductDataSource.countries", requestBody: { primaryProductDataSource: { countries: [country] } } },
                REQUEST,
              ),
            );
          }
          return name;
        }
        pageToken = page.nextPageToken ?? undefined;
      } while (pageToken);

      const made = await ask(() =>
        sources.accounts.dataSources.create(
          { parent, requestBody: { displayName: DATA_SOURCE_NAME, primaryProductDataSource: { countries: [country] } } },
          REQUEST,
        ),
      );
      if (!made.name) throw new GoogleRefusal("Google did not create the product list.", null);
      return made.name;
    },

    /** Adds the product, or replaces the copy already there. */
    async insert(dataSource: string, offer: ReturnType<typeof productOffer>) {
      await ask(() => products.accounts.productInputs.insert({ parent, dataSource, requestBody: offer }, REQUEST));
    },
  };
}

export type MerchantClient = Awaited<ReturnType<typeof merchantClient>>;
