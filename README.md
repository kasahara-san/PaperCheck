<div align="center">

# PaperCheck

**論文PDFに線を引いて、その場でコメント。**

<img src="docs/demo.gif" width="960" alt="PaperCheckの紹介動画">

</div>

## インストール

ターミナルを開いて、上から順に貼り付けます。

### macOS

```sh
xcode-select --install   # 入っていればエラーが出るので、そのまま次へ
```

```sh
git clone https://github.com/kasahara-san/PaperCheck.git
cd PaperCheck
./app/build-mac.sh
mv PaperCheck.app /Applications/
open /Applications/PaperCheck.app
```

### Windows（PowerShell）

```powershell
winget install Git.Git
winget install Python.Python.3.13
```

PowerShellを開き直して、

```powershell
git clone https://github.com/kasahara-san/PaperCheck.git
cd PaperCheck
.\app\install-windows.bat
```

スタートメニューから **PaperCheck** を開きます。

### Ubuntu

```sh
sudo apt install -y git python3
git clone https://github.com/kasahara-san/PaperCheck.git
cd PaperCheck
sh app/install-ubuntu.sh
```

アプリ一覧から **PaperCheck** を開きます。

<sub>[MIT License](LICENSE)・無保証。使用による損害について、開発者は責任を負いません。</sub>
