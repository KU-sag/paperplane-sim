@echo off
chcp 65001 >nul
rem GliderSim を最新にして GliderSim.exe を作り直す。ダブルクリックで実行する
cd /d "%~dp0"

rem 取り込みでこのファイル自体が書き換わっても動くように、全体を1つのかっこで囲んで先に読み込ませる
(
  where git >nul 2>nul
  if errorlevel 1 (
    echo [1/2] Git が見つからないので、更新は飛ばします。
  ) else if exist ".git" (
    echo [1/2] GitHub から最新版を取り込みます...
    git pull --ff-only
    if errorlevel 1 (
      echo.
      echo 取り込めませんでした。このPCで変更したファイルがあるか、ネットにつながっていない可能性があります。
      echo 「git status」で確認してください。いまのファイルのままビルドを続けます。
      echo.
    )
  ) else (
    echo [1/2] Git のフォルダーではないので、更新は飛ばします。
  )

  echo [2/2] GliderSim.exe を作ります...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0desktop\build.ps1"
  if errorlevel 1 (
    echo.
    echo ビルドに失敗しました。上のメッセージを確認してください。
    pause
    exit /b 1
  )
  echo.
  echo 完了しました。このフォルダーの GliderSim.exe を開いてください。
  pause
)
