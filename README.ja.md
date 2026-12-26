<div align="center">

[English](README.md) | **日本語**

<img src="docs/demo.gif" width="960" alt="PaperCheckの紹介動画">

</div>

## インストール

お使いのOSを開き、ターミナルに順に貼り付けます。

---

<details>
<summary><b>macOS</b> 13 以降</summary>
<br>

**1.** 開発ツールを入れる（入っていれば次へ）

```sh
xcode-select --install
```

**2.** PaperCheckを入れて開く

```sh
git clone https://github.com/kasahara-san/PaperCheck.git
cd PaperCheck
./app/build-mac.sh
mv PaperCheck.app /Applications/
open /Applications/PaperCheck.app
```

</details>

---

<details>
<summary><b>Windows</b> 10 / 11</summary>
<br>

**1.** PowerShellで、GitとPythonを入れる（入っていれば次へ）

```powershell
winget install Git.Git
winget install Python.Python.3.13
```

**2.** PowerShellを開き直して、PaperCheckを入れる

```powershell
git clone https://github.com/kasahara-san/PaperCheck.git
cd PaperCheck
.\app\install-windows.bat
```

**3.** スタートメニューから開く

</details>

---

<details>
<summary><b>Ubuntu</b> 22.04 以降</summary>
<br>

**1.** PaperCheckを入れる

```sh
sudo apt install -y git python3
git clone https://github.com/kasahara-san/PaperCheck.git
cd PaperCheck
sh app/install-ubuntu.sh
```

**2.** アプリ一覧から開く

</details>

## ライセンス

[MIT License](LICENSE)。無保証です。使用による損害について、開発者は責任を負いません。
