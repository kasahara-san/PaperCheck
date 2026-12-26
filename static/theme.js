// 配色（黒／白）。画面が描かれる前に適用するため、headで読み込む。
// Macアプリは起動のたびにポートが変わるので、ポートに依存しないCookieに保存する。
const theme = {
  toggle() {
    const next = document.documentElement.dataset.theme === "black" ? "white" : "black";
    document.cookie = `papercheck_theme=${next}; path=/; max-age=31536000; samesite=strict`;
    theme.apply();
    dispatchEvent(new Event("themechange"));
  },
  apply() {
    const color = /(?:^|; )papercheck_theme=white/.test(document.cookie) ? "white" : "black";
    document.documentElement.dataset.theme = color;
    // Macアプリのタイトルバーは、この色に合わせて変わる
    document.querySelector("meta[name=theme-color]").content = color === "black" ? "#111113" : "#ffffff";
  },
};
theme.apply();
