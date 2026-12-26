// 表示言語（日本語／英語）。日本語の文をそのままキーにして、英訳をen.jsonから引く。
const en = await (await fetch("/static/en.json")).json();
const saved = document.cookie.match(/(?:^|; )papercheck_lang=(ja|en)/)?.[1];
let lang = saved ?? (navigator.language.startsWith("ja") ? "ja" : "en");

// サーバーからは、{path} などに値の入った文が届く。型に当てはめて訳し、値を戻す
const templates = Object.entries(en).filter(([ja]) => ja.includes("{")).map(([ja, text]) => {
  const names = [...ja.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  const escaped = ja.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return { pattern: new RegExp(`^${escaped.join("(.+)")}$`, "s"), names, text };
});

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);

export function t(ja, values = {}) {
  if (lang === "ja") return fill(ja, values);
  if (en[ja]) return fill(en[ja], values);
  for (const { pattern, names, text } of templates) {
    const match = ja.match(pattern);
    if (match) return fill(text, Object.fromEntries(names.map((name, i) => [name, match[i + 1]])));
  }
  return ja;
}

// index.htmlに書かれた文。日本語の原文を覚えておき、切り替えのたびに入れ直す
const fixed = [];
const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
while (walker.nextNode()) {
  const node = walker.currentNode;
  if (node.nodeType === Node.TEXT_NODE) {
    const ja = node.data.trim();
    if (en[ja]) {
      const [before, after] = node.data.split(ja);
      fixed.push(() => { node.data = before + t(ja) + after; });
    }
  } else {
    for (const name of ["title", "placeholder", "aria-label"]) {
      const ja = node.getAttribute(name);
      if (en[ja]) fixed.push(() => node.setAttribute(name, t(ja)));
    }
  }
}

function apply() {
  document.documentElement.lang = lang;
  fixed.forEach((update) => update());
  window.webkit?.messageHandlers?.language?.postMessage(lang); // Macアプリのメニューも合わせる
}

document.querySelectorAll(".lang-toggle").forEach((button) => {
  button.onclick = () => {
    lang = lang === "ja" ? "en" : "ja";
    // Cookieに保存する理由は、theme.jsと同じ
    document.cookie = `papercheck_lang=${lang}; path=/; max-age=31536000; samesite=strict`;
    apply();
    dispatchEvent(new Event("langchange"));
  };
});
apply();
