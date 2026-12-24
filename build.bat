@echo off
chcp 65001 >nul
rem GliderSim を最新にして GliderSim.exe を作り直す。ダブルクリックで実行する
rem 取り込みでこのファイル自体が書き換わっても動くよう、処理はかっこで囲んで先に読み込ませる
cd /d "%~dp0"
(
  set "GIT=git"
  where git >nul 2>nul
  if errorlevel 1 (
    set "GIT="
    if exist "%ProgramFiles%\Git\cmd\git.exe" set "GIT=%ProgramFiles%\Git\cmd\git.exe"
    if exist "%LocalAppData%\Programs\Git\cmd\git.exe" set "GIT=%LocalAppData%\Programs\Git\cmd\git.exe"
  )
  call :update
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
  exit /b 0
)

rem 最新版の取り込み。以前のリポジトリには GliderSim.exe が入っていたので、作り直した exe があると取り込みが止まる。取り込む前にその版へ戻す（このあと作り直す。いまの版では何もしない）
:update
(
  if not defined GIT (
    echo [1/2] Git が見つからないので、更新は飛ばします。
    exit /b 0
  )
  if not exist ".git" (
    echo [1/2] Git のフォルダーではない（ZIP で取ったなど）ので、更新は飛ばします。
    exit /b 0
  )
  echo [1/2] GitHub から最新版を取り込みます...
  "%GIT%" checkout -- GliderSim.exe 2>nul
  "%GIT%" pull --ff-only
  if errorlevel 1 (
    echo.
    echo 取り込めませんでした。このPCで変更したファイルがあるか、ネットにつながっていない可能性があります。
    echo 「git status」で確認してください。いまのファイルのままビルドを続けます。
    echo.
  )
  exit /b 0
)
