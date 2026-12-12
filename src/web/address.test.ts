import { describe, expect, it } from "vitest";
import { addressToUrl, firstUrl, isLocalAddress, isWebUrl, searchUrl, shortAddress } from "./address";

const google = (query: string) => `https://www.google.com/search?q=${encodeURIComponent(query)}`;

describe("what the address field leads to", () => {
  it("opens a web address as typed", () => {
    expect(addressToUrl("https://en.wikipedia.org/wiki/Mutex")).toBe("https://en.wikipedia.org/wiki/Mutex");
    expect(addressToUrl("  http://example.com/a?b=1  ")).toBe("http://example.com/a?b=1");
  });

  it("adds https:// to a bare domain", () => {
    expect(addressToUrl("example.com")).toBe("https://example.com/");
    expect(addressToUrl("en.wikipedia.org/wiki/Semaphore_(programming)")).toBe("https://en.wikipedia.org/wiki/Semaphore_(programming)");
    expect(addressToUrl("docs.rs:443/tokio")).toBe("https://docs.rs/tokio");
  });

  it("uses http:// for this computer and local network addresses", () => {
    expect(addressToUrl("localhost:3000/docs")).toBe("http://localhost:3000/docs");
    expect(addressToUrl("192.168.1.20")).toBe("http://192.168.1.20/");
  });

  it("searches Google for words, single words and things that only look like file names", () => {
    expect(addressToUrl("what is a mutex")).toBe(google("what is a mutex"));
    expect(addressToUrl("mutex")).toBe(google("mutex"));
    expect(addressToUrl("node.js")).toBe(google("node.js"));
    expect(addressToUrl("main.rs")).toBe(google("main.rs"));
  });

  it("never opens other kinds of address", () => {
    expect(addressToUrl("javascript:alert(1)")).toBe(google("javascript:alert(1)"));
    expect(addressToUrl("file:///etc/passwd")).toBe(google("file:///etc/passwd"));
    expect(addressToUrl("tauri://localhost/")).toBe(google("tauri://localhost/"));
  });

  it("leads nowhere when nothing is typed", () => {
    expect(addressToUrl("   ")).toBeNull();
  });
});

describe("a web address in a chat message", () => {
  it("finds the first one", () => {
    expect(firstUrl("Explain https://en.wikipedia.org/wiki/Mutex please")).toBe("https://en.wikipedia.org/wiki/Mutex");
    expect(firstUrl("see http://a.com/x and https://b.com")).toBe("http://a.com/x");
  });

  it("leaves out punctuation around it, but keeps brackets that belong to it", () => {
    expect(firstUrl("Is this right (https://example.com/page)?")).toBe("https://example.com/page");
    expect(firstUrl("Read https://en.wikipedia.org/wiki/Semaphore_(programming).")).toBe(
      "https://en.wikipedia.org/wiki/Semaphore_(programming)",
    );
    expect(firstUrl("Look at https://example.com/a, then answer")).toBe("https://example.com/a");
  });

  it("takes www. addresses too, and nothing else", () => {
    expect(firstUrl("try www.example.com/guide")).toBe("https://www.example.com/guide");
    expect(firstUrl("what is a mutex?")).toBeNull();
    expect(firstUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("web addresses", () => {
  it("knows which ones are web pages", () => {
    expect(isWebUrl("https://example.com")).toBe(true);
    expect(isWebUrl("http://localhost:8080/")).toBe(true);
    expect(isWebUrl("javascript:alert(1)")).toBe(false);
    expect(isWebUrl("file:///etc/passwd")).toBe(false);
    expect(isWebUrl("not a url")).toBe(false);
  });

  it("shortens one for showing: the site and the path, without https:// and www.", () => {
    expect(shortAddress("https://www.example.com/guide/locks?x=1")).toBe("example.com/guide/locks");
    expect(shortAddress("https://example.com/")).toBe("example.com");
    expect(shortAddress("not a url")).toBe("not a url");
  });
});

describe("searchUrl", () => {
  it("searches even for words that look like an address", () => {
    expect(searchUrl("example.com")).toBe(google("example.com"));
    expect(searchUrl("  rust ownership ")).toBe(google("rust ownership"));
  });
});

describe("isLocalAddress: this computer or the local network", () => {
  it("knows this computer and private networks", () => {
    for (const url of [
      "http://localhost:3000/",
      "http://app.localhost/",
      "http://127.0.0.1/",
      "http://10.0.0.8/admin",
      "http://172.16.4.1/",
      "http://172.31.255.255/",
      "http://192.168.1.1/reset",
      "http://169.254.10.1/",
      "http://0.0.0.0:8080/",
      "http://printer.local/",
      "http://[::1]:8080/",
      "http://[fe80::1]/",
      "http://[fd12:3456::1]/",
    ]) {
      expect(isLocalAddress(url), url).toBe(true);
    }
  });

  it("leaves the public web alone", () => {
    for (const url of ["https://en.wikipedia.org/", "http://172.32.0.1/", "http://11.0.0.1/", "https://192.169.0.1/", "https://local.example.com/", "http://[2606:4700::1111]/"]) {
      expect(isLocalAddress(url), url).toBe(false);
    }
  });

  it("is not fooled by something that is not an address", () => {
    expect(isLocalAddress("not a url")).toBe(false);
  });
});
