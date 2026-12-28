import { describe, expect, it } from "vitest";
import { agentSource, sourceOf } from "./traffic-source";

const from = (query: string, referrer?: string, host = "shop.example.com") =>
  sourceOf({ params: new URLSearchParams(query), referrer, host });

describe("where a shopper came from", () => {
  it("reads the page that linked here", () => {
    expect(from("", "https://chatgpt.com/")).toBe("chatgpt");
    expect(from("", "https://www.perplexity.ai/search?q=x")).toBe("perplexity");
    expect(from("", "https://gemini.google.com/app")).toBe("gemini");
    expect(from("", "https://www.google.co.uk/")).toBe("google");
    expect(from("", "https://copilot.microsoft.com/")).toBe("copilot");
    expect(from("", "https://l.instagram.com/")).toBe("meta");
    expect(from("", "https://some-blog.example/")).toBe("other");
    expect(from("", "news.example")).toBe("other");
  });

  it("does not take a lookalike for the real site", () => {
    expect(from("", "https://notchatgpt.com/")).toBe("other");
    expect(from("", "https://chatgpt.com.evil.example/")).toBe("other");
    expect(from("", "https://box.com/")).toBe("other");
  });

  it("says nothing for a direct visit, this store's own pages, or an address it cannot read", () => {
    expect(from("")).toBeNull();
    expect(from("", "https://shop.example.com/p/mug")).toBeNull();
    expect(from("", "https://www.shop.example.com/")).toBeNull();
    expect(from("", "http://acme.localhost:3000/", "acme.localhost:3000")).toBeNull();
    expect(from("", "http://%%%")).toBeNull();
  });

  it("believes the link's own tag before the page it was on", () => {
    expect(from("utm_source=chatgpt.com", "https://www.google.com/")).toBe("chatgpt");
    expect(from("utm_source=Microsoft-Shopping")).toBe("microsoft_shopping");
    expect(from("utm_source=spring-flyer")).toBe("other");
    expect(from("utm_source=constructor")).toBe("other");
    expect(from("utm_source=&fbclid=abc")).toBe("meta");
    expect(from("srsltid=abc")).toBe("google");
  });

  it("names an assistant that fills a cart itself, and not a search crawler", () => {
    expect(agentSource("GPTBot")).toBe("chatgpt");
    expect(agentSource("Agent")).toBe("agent");
    expect(agentSource("Googlebot")).toBeNull();
    expect(agentSource("Other")).toBeNull();
  });
});
