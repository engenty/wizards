import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MockLanguageModelV3 } from "ai/test";
import { beforeAll, describe, expect, it, vi } from "vitest";

// The first visit reads a company's website into its space: its name, what it does, its logo,
// colours, fonts, facts and big pictures. sfg.at as saved in test/fixtures/sfg (WordPress with a
// Tailwind theme): the logo is an inline drawing coloured by the stylesheet, the colours sit behind
// var() chains, the hero image's alt text names a logo, the stylesheet names its font by its
// weights too, and the facts (the full name, the register entry, the management) are on the
// imprint.

const dir = mkdtempSync(join(tmpdir(), "wizards-website-setup-"));
process.env.DATA_DIR = join(dir, "data");
process.env.APP_URL = "http://localhost:5181";
process.env.LOCAL_ACCESS_KEY = "test-key";
process.env.PLUGINS_DIR = join(dir, "plugins");
process.env.PLUGINS_WATCH = "0";
process.env.PLUGIN_JOBS = "0";
process.env.AI_GATEWAY_API_KEY = "";
process.env.OPENAI_API_KEY = "";
process.env.ANTHROPIC_API_KEY = "";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/sfg/${name}`, import.meta.url), "utf8");

const SITE = "https://www.sfg.at";
const THEME = `${SITE}/wp-content/themes/sfg/assets/dist/styles`;
const HERO = `${SITE}/wp-content/uploads/2025/09/ips_website-2400-x-1600-px_ohne-text-1620x1080.jpg`;
const SHARE = `${SITE}/wp-content/uploads/2019/11/atm_vid_image_03.jpg`;
const LEGAL_NAME = "Steirische Wirtschaftsförderungsgesellschaft m.b.H.";
const PURPOSE =
  "Die Dienstleistungen der Steirische Wirtschaftsförderungsgesellschaft m.b.H. unterstützen auf Basis des Wirtschaftsförderungsgesetzes des Landes Steiermark steirische Unternehmen bei der Beschleunigung ihres wirtschaftlichen Erfolges. Mehr als 25.000 Betriebe mit (Stamm-)Sitz in der Steiermark sind direkte Zielgruppe des Unternehmens, insbesondere in den Bereichen gewerbliche und industrielle Produktion, Handwerk, Handel und unternehmensbezogene Dienstleistung. Die Steirische Wirtschaftsförderungsgesellschaft m.b.H. unterliegt der Kontrolle des Steiermärkischer Landesrechnungshofs.";
const PROFILES = {
  linkedin: "https://www.linkedin.com/company/sfg---steirische-wirtschaftsförderung",
  facebook: "https://www.facebook.com/SteirischeWirtschaftsfoerderungSFG",
  instagram: "https://www.instagram.com/sfg.wirtschaftsfoerderung",
  youtube: "https://www.youtube.com/user/sfgkommunikation",
};

// The fetch guard would resolve DNS; the test answers for the web itself.
const pages = new Map<string, { mime: string; body: string | Uint8Array }>();
const fetched: string[] = [];
vi.mock("../src/tools/net-guard", () => ({
  safeFetch: async (url: string) => {
    fetched.push(url);
    const page = pages.get(url);
    if (!page) {
      throw new Error("unreachable");
    }
    const res = new Response(page.body, { headers: { "content-type": page.mime } });
    Object.defineProperty(res, "url", { value: url });
    return res;
  },
}));

// The model the setup asks after the patterns: none (the patterns' reading stands) unless a test
// gives it an answer.
const llm = vi.hoisted(() => ({ answer: null as unknown, prompts: [] as string[] }));
vi.mock("../src/models.js", async (original) => {
  const models = await original<typeof import("../src/models.js")>();
  return {
    ...models,
    textModel: async () => {
      if (llm.answer === null) {
        throw new models.ModelUnavailableError("No model in this test.");
      }
      return {
        model: new MockLanguageModelV3({
          doGenerate: async (options) => {
            llm.prompts.push(JSON.stringify(options.prompt));
            return {
              content: [{ type: "text", text: JSON.stringify(llm.answer) }],
              finishReason: { unified: "stop", raw: "stop" },
              usage: {
                inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 1, text: 1, reasoning: undefined },
              },
              warnings: [],
            };
          },
        }),
        ref: "test/scripted",
        vendor: "test",
        gateway: false,
        metered: true,
      };
    },
  };
});

function serveSite(overrides: Record<string, string> = {}) {
  pages.clear();
  pages.set(`${SITE}/`, { mime: "text/html", body: fixture("home.html") });
  pages.set(`${SITE}/impressum/`, { mime: "text/html", body: fixture("impressum.html") });
  pages.set(`${SITE}/kontakt/`, { mime: "text/html", body: fixture("kontakt.html") });
  pages.set(`${THEME}/style.css?ver=9745a0bbf2171613cb4c47801ea0cde7`, {
    mime: "text/css",
    body: fixture("style.css"),
  });
  pages.set(`${THEME}/tailwind.css?ver=1789977577`, {
    mime: "text/css",
    body: fixture("tailwind.css"),
  });
  for (const [url, body] of Object.entries(overrides)) {
    pages.set(url, { mime: "text/html", body });
  }
}

const svgOf = (url: string) => Buffer.from(url.split(",")[1], "base64").toString();

let website: typeof import("../src/agents/website");
let onboarding: typeof import("../src/services/onboarding");

beforeAll(async () => {
  const client = await import("../src/db/client");
  await client.migrateControlDb();
  await client.openTenantDb("local");
  website = await import("../src/agents/website");
  onboarding = await import("../src/services/onboarding");
}, 60_000);

describe("the logo", () => {
  it("is the drawing in the header's home link, in the colours the stylesheet gives it", async () => {
    serveSite();
    const reading = await website.readWebsite(`${SITE}/`, undefined, { inline: true });
    const [first] = reading.brand.logos;
    expect(first.url).toMatch(/^data:image\/svg\+xml;base64,/);
    // fill-accent → var(--color-accent) → var(--sfg-color-accent) → var(--sfg-accent);
    // text-foreground → var(--color-foreground) → var(--sfg-black), for its currentColor text.
    expect(svgOf(first.url)).toMatch(/^<svg fill="#a6c93f" color="#2b2b32" xmlns=/);
    // The language switch is a home link too; its check mark is no logo.
    expect(reading.brand.logos).toHaveLength(1);
  });

  it("is never the hero picture whose alt text names a logo", async () => {
    serveSite();
    for (const inline of [true, false]) {
      const reading = await website.readWebsite(`${SITE}/`, undefined, { inline });
      expect(reading.brand.logos.map((l) => l.url)).not.toContain(HERO);
    }
    expect((await website.scanLogos(`${SITE}/`)).map((l) => l.url)).not.toContain(HERO);
    expect((await website.scanImages(`${SITE}/`)).map((i) => i.url)).toContain(HERO);
  });
});

describe("the brand material", () => {
  it("is the share image and the hero, not the teasers", async () => {
    serveSite();
    const reading = await website.readWebsite(`${SITE}/`);
    expect(reading.brand.images.filter((i) => i.hero).map((i) => i.url)).toEqual([SHARE, HERO]);
    expect(reading.brand.images.length).toBeGreaterThan(2);
  });
});

describe("the colours", () => {
  it("follows var() chains and color-mix() to the colours the page draws", async () => {
    serveSite();
    const { variables } = (await website.readWebsite(`${SITE}/`)).brand;
    const value = (name: string) => variables.find((v) => v.name === name)?.value;
    expect(value("--sfg-color-accent")).toBe("#a6c93f");
    expect(value("--sfg-color-secondary")).toBe("#432a74");
    // color-mix(in oklch, var(--sfg-color-accent) 20%, white), as the theme compiles it; one
    // colour by two names is listed once.
    expect(variables.filter((v) => v.name.endsWith("accent-200"))).toEqual([
      { name: "--color-accent-200", value: "#edf4d9" },
    ]);
    // tailwind.css comes after style.css: its root definition wins, as in the browser.
    expect(value("--sfg-color-primary")).toBe("#2b2b32");
  });

  it("leaves out WordPress's preset palette", async () => {
    serveSite();
    const { variables, frequent } = (await website.readWebsite(`${SITE}/`)).brand;
    expect(variables.some((v) => v.name.startsWith("--wp--preset--"))).toBe(false);
    expect(frequent).not.toContain("#cf2e2e");
  });

  it("gives the setup the accent and the secondary colour", async () => {
    serveSite();
    const reading = await website.readWebsite(`${SITE}/`);
    expect(onboarding.brandColors(reading.brand).map((c) => c.value)).toEqual([
      "#a6c93f",
      "#432a74",
    ]);
  });
});

describe("the name and the about text", () => {
  it("are the name the site gives itself and the imprint's account of what the company does", async () => {
    serveSite();
    const reading = await website.readWebsite(`${SITE}/`);
    expect(reading.siteName).toBe("SFG");
    const contact = await website.readContact(reading);
    // The meta description is a slogan and the home page's teasers are short.
    expect(onboarding.aboutOf(reading.description, reading.text, contact.purpose)).toBe(PURPOSE);
  });

  it("keep the slogan only where nothing longer is there", () => {
    const slogan = "Wir brennen für die Zukunft – wir rennen für die Steiermark.";
    expect(onboarding.aboutOf(slogan, "# Willkommen\n\nKurz.", "")).toBe(slogan);
    const prose =
      "Die Tischlerei Holz fertigt seit 1950 Möbel nach Maß, von der Küche bis zum Ladenbau, und plant sie mit ihren Kundinnen und Kunden Stück für Stück.";
    expect(onboarding.aboutOf(slogan, `[Start](/)\n\n${prose}`, PURPOSE)).toBe(prose);
  });
});

describe("the facts", () => {
  it("come from the imprint, read once the home page leaves gaps", async () => {
    serveSite();
    const reading = await website.readWebsite(`${SITE}/`);
    expect(reading.links[0].url).toBe(`${SITE}/kontakt/`);
    expect(reading.links.map((l) => l.url)).toContain(`${SITE}/impressum/`);
    fetched.length = 0;
    expect(await website.readContact(reading)).toEqual({
      street: "Nikolaiplatz 2",
      postcode: "8020",
      city: "Graz",
      phone: "+43 316 7093-0",
      email: "office@sfg.at",
      vatId: "ATU53720004",
      company: LEGAL_NAME,
      register: "FN 44903 i",
      court: "Landes- als Handelsgericht Graz",
      management: "Christoph Ludwig",
      purpose: PURPOSE,
      // The home page's footer links them; the imprint's text names LinkedIn otherwise.
      ...PROFILES,
    });
    // The imprint said it all: the contact page is not fetched.
    expect(fetched).toEqual([`${SITE}/impressum/`]);
  });

  it("are completed from the contact page where the imprint lacks one", async () => {
    serveSite({
      [`${SITE}/impressum/`]: fixture("impressum.html").replace(/<p>E-Mail:[\s\S]*?<\/p>/, ""),
    });
    const reading = await website.readWebsite(`${SITE}/`);
    fetched.length = 0;
    expect((await website.readContact(reading)).email).toBe("office@sfg.at");
    expect(fetched).toEqual([`${SITE}/impressum/`, `${SITE}/kontakt/`]);
  });

  it("take the company's own address and number on a page that lists its people too", () => {
    expect(website.contactOf(fixture("kontakt.html"), `${SITE}/kontakt/`)).toEqual({
      street: "Nikolaiplatz 2",
      postcode: "8020",
      city: "Graz",
      phone: "+43 316 7093-0",
      email: "office@sfg.at",
    });
  });

  it("take structured data first", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "LocalBusiness",
          address: {
            "@type": "PostalAddress",
            streetAddress: "Hauptstraße 12/3",
            postalCode: "4020",
            addressLocality: "Linz",
          },
          telephone: "+43 732 123456",
          email: "mailto:hallo@tischlerei.at",
          vatID: "ATU12345678",
        },
      ],
    })}</script><body><p>Musterweg 1, 1010 Wien</p></body>`;
    expect(website.contactOf(html, "https://tischlerei.at/")).toEqual({
      street: "Hauptstraße 12/3",
      postcode: "4020",
      city: "Linz",
      phone: "+43 732 123456",
      email: "hallo@tischlerei.at",
      vatId: "ATU12345678",
    });
  });

  it("read an address written out and an e-mail written to dodge robots", () => {
    const html =
      "<body><footer><p>Tischlerei Holz GmbH<br>Am Bahnhof 3a<br>D-80331 München</p>" +
      "<p>T: 089 123 45 67 · Fax: 089 123 45 68</p><p>E-Mail: info (at) holz.de</p>" +
      "<p>USt-IdNr.: DE 123 456 789</p></footer></body>";
    expect(website.contactOf(html, "https://www.holz.de/")).toEqual({
      street: "Am Bahnhof 3a",
      postcode: "80331",
      city: "München",
      phone: "089 123 45 67",
      email: "info@holz.de",
      vatId: "DE123456789",
      company: "Tischlerei Holz GmbH",
    });
  });

  it("read a German imprint's register entry and managing directors", () => {
    const html =
      "<body><h1>Impressum</h1><p>Muster Software GmbH, Hauptstraße 5, 10115 Berlin</p>" +
      "<p>Geschäftsführer: Anna Berger und Dr. Max Muster</p>" +
      "<p>Registergericht: Amtsgericht Charlottenburg<br>Registernummer: HRB 123456 B</p>" +
      '<p><a href="https://www.facebook.com/sharer.php?u=x">Teilen</a>' +
      '<a href="https://de.linkedin.com/company/muster-software?trk=x">LinkedIn</a></p></body>';
    expect(website.contactOf(html, "https://muster.de/impressum")).toMatchObject({
      company: "Muster Software GmbH",
      register: "HRB 123456 B",
      court: "Amtsgericht Charlottenburg",
      management: "Anna Berger und Dr. Max Muster",
      linkedin: "https://de.linkedin.com/company/muster-software",
    });
    expect(website.contactOf(html, "https://muster.de/impressum").facebook).toBeUndefined();
  });
});

describe("the model after the patterns", () => {
  it("keeps only names and facts whose words are on the pages", async () => {
    const { grounded } = await import("../src/agents/company");
    const pages = [
      {
        url: SITE,
        text: "Impressum\n\nMuster GmbH\n\n[LinkedIn](https://www.linkedin.com/company/muster-gro%C3%9Fhandel)",
      },
    ];
    expect(
      grounded(
        {
          name: "Muster AG",
          company: "Muster GmbH",
          about: "Kurz.",
          facts: [
            { label: "LinkedIn", value: "https://www.linkedin.com/company/muster-großhandel" },
            { label: "Geschäftsführung", value: "Max Muster" },
          ],
          fonts: [{ family: "Inter", role: "Fließtext" }],
        },
        pages,
        [{ family: "Inter", weights: [400] }],
      ),
    ).toEqual({
      company: "Muster GmbH",
      facts: [{ label: "LinkedIn", value: "https://www.linkedin.com/company/muster-großhandel" }],
      fonts: [{ family: "Inter", role: "Fließtext", weights: [400] }],
    });
  });

  it("leaves the patterns' reading where the model's answer is unusable", async () => {
    const { readCompany } = await import("../src/agents/company");
    llm.answer = "no profile here";
    expect(
      await readCompany({
        lang: "de",
        pages: [{ url: SITE, text: "Impressum" }],
        found: { name: "SFG", about: "", facts: [], fonts: [] },
      }),
    ).toBeNull();
    llm.answer = null;
  });
});
