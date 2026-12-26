<div align="center">

**English** | [日本語](README.ja.md)

<img src="docs/demo.gif" width="960" alt="PaperCheck in 15 seconds">

</div>

## Install

Open your OS below and paste the commands into a terminal, in order.

---

<details>
<summary><b>macOS</b> 13+</summary>
<br>

**1.** Install the developer tools (skip if you have them)

```sh
xcode-select --install
```

**2.** Install and open PaperCheck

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

**1.** In PowerShell, install Git and Python (skip if you have them)

```powershell
winget install Git.Git
winget install Python.Python.3.13
```

**2.** Reopen PowerShell and install PaperCheck

```powershell
git clone https://github.com/kasahara-san/PaperCheck.git
cd PaperCheck
.\app\install-windows.bat
```

**3.** Open it from the Start menu

</details>

---

<details>
<summary><b>Ubuntu</b> 22.04+</summary>
<br>

**1.** Install PaperCheck

```sh
sudo apt install -y git python3
git clone https://github.com/kasahara-san/PaperCheck.git
cd PaperCheck
sh app/install-ubuntu.sh
```

**2.** Open it from the app list

</details>

## License

[MIT License](LICENSE). No warranty. The developers are not liable for any damage arising from its use.
