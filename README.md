# GliderSim — 小型滑空機 飛行解析

全長 200 mm 級の滑空機（紙飛行機など）を、初速 0 で静かに投下したときの飛び方と飛距離を計算し、設計を詰めるための Windows アプリです。ブラウザで `index.html` を開いても使えます。

## 始め方

**すぐ使う**: [Releases](https://github.com/KU-sag/paperplane-sim/releases/latest) から `GliderSim.exe` をダウンロードしてダブルクリックします（インストール不要）。署名のない exe なので、初回に警告が出たら「詳細情報」→「実行」を押します。

**ソースから作る**: Windows 10/11 と Git があれば使えます（ビルドには Windows 付属のコンパイラーを使います）。

```powershell
cd $HOME\Documents
git clone https://github.com/KU-sag/paperplane-sim.git
```

`paperplane-sim` フォルダーの **`build.bat`** をダブルクリックすると、最新版を取り込んで `GliderSim.exe` を作ります。更新も `build.bat` だけです（exe はリポジトリに含めていません）。設計は `ドキュメント\GliderSim` に自動保存されます。

## できること

- **形状の編集**: 部品ごとに点を打ち、面・折り線・舵・棒で機体を作る（上・横・後ろの3面図）。ひな形9種、`機体例/` に作例
- **計算**: 飛行軌跡（2次元／3次元、速度で色分け）、空力・安定、3D風洞、投下角度ごとの飛距離
- **設計の詰め**: 自動最適化（CMA-ES）、ばらつき解析、試験飛行の記録による実測合わせ
- **記録と製作**: 版の保存と復元、案の比較、寸法入りの実寸型紙（SVG）
- **AI 連携**: `GliderSim.exe --mcp` が MCP サーバーになる。`AI向け設計書.md` を渡すと AI が機体を提案できる

規定は「初速 0、投下角 0～−90°、どの2点間も 200 mm 以下」を想定し、素材（バルサ・ケント紙・スチレンペーパー）とおもり（ゼムクリップ）は部位ごとに選びます。

## 計算エンジン

| エンジン | 内容 |
|---|---|
| 標準 | 渦格子法と薄翼理論、一般的な目安の値 |
| 低速実験 | 平板と反り板の低レイノルズ数（1,000～21,000）の風洞データに合わせた翼の性質 |
| 動的失速 | 低速実験に、失速の時間遅れを加えたもの（時定数は仮の値） |
| 低速実験 v1.1 | 低速実験に、力のかかる前後位置（ピッチングモーメント）の風洞データを加え、失速後の揚力を合わせ直したもの |

運動は 6 自由度で、付加質量と地面効果を含みます。

## 進め方

1. 形を作り、「設計の点検」の警告をなくす
2. 作った機体の質量・重心と、クリップ・素材の実際の重さを入れる
3. 試験飛行を3件以上記録して「実測合わせ」をする（省くと飛距離の絶対値は当てにならない）
4. 最適化とばらつき解析で詰め、型紙を 100% で印刷して作る

## 注意

計算式の検証（`node tests/test.js`、`node tests/test-mcp.js`）はしていますが、**実機の飛行データとは照合していません**。翼のたわみ、片翼だけの失速、宙返りや失速後の動きは精度が低いので、結果は試験飛行で確かめてください。

操作の細部、計算の中身、出典、限界は **[詳しい説明.md](詳しい説明.md)** にあります。

## 計算エンジンの補正に使った論文

「低速実験」エンジンの翼の性質は、次の論文の図から値を目で読み取って合わせています（係数で 0.01～0.03 程度の読み取り誤差があります）。

1. Okamoto, M., Ebina, K. (2016). Effectiveness of Large-Camber Circular Arc Airfoil at Very Low Reynolds Numbers. *Transactions of the Japan Society for Aeronautical and Space Sciences*, 59(5), 295–304. https://www.jstage.jst.go.jp/article/tjsass/59/5/59_T-15-69/_article — 平板と円弧反り板の二次元の値（Re 1,000～10,000）。Fig. 4～8 から最小抗力、揚抗曲線、剥離が広がりはじめる揚力を読み取った
2. Koning, W. J. F., Romander, E. A., Johnson, W. (2018). Low Reynolds Number Airfoil Evaluation for the Mars Helicopter Rotor. NASA. https://ntrs.nasa.gov/citations/20180008702 — Fig. 12～17 に引用された有限翼のデータ（Re 11,000～21,000）から、失速の揚力と失速後の揚力を決めた。引用元は次の 3 と、Okamoto ほか（1996）。後者は原論文を確認していない
3. Laitone, E. V. (1997). Wind tunnel tests of wings at Reynolds numbers below 70 000. *Experiments in Fluids*, 23, 405–409. https://doi.org/10.1007/s003480050128

「動的失速」エンジンの式の形は次の 4 に、時定数の考え方は 5 によります。平板に使える時定数の実験値はないため、値は仮のもので、実測合わせで推定します。

4. Goman, M., Khrabrov, A. (1994). State-space representation of aerodynamic characteristics of an aircraft at high angles of attack. *Journal of Aircraft*, 31(5).
5. Ayancik, F., Mulleners, K. (2022). All you need is time to generalise the Goman–Khrabrov dynamic stall model. *Journal of Fluid Mechanics*, 942, R8. https://doi.org/10.1017/jfm.2022.381

「低速実験 v1.1」は、上の 1 の Fig. 4～6 にある揚力・抗力・モーメントの点を、PDF の図形データから座標として取り出して合わせています。失速が進んだあとの力の位置は、次の 6 とも比べました。

6. Li, H., Goodwill, T., Wang, Z. J., Ristroph, L. (2022). Centre of mass location, flight modes, stability and dynamic modelling of gliders. *Journal of Fluid Mechanics*, 937, A6. https://doi.org/10.1017/jfm.2022.89 — 平板の圧力中心の実測（Re 2,000～4,000、迎角 0～90°）

## 貢献者

- [KU-sag](https://github.com/KU-sag) — 企画、要件、試験
- Claude（Anthropic の AI、Claude Code） — コード、計算エンジン、文書の作成

## ライセンス

MIT（`LICENSE`）。このソフトウェアは「現状のまま」提供され、作者と貢献者は、その利用や結果（計算結果、作った機体、競技の成績などを含む）について一切の責任を負いません。`desktop/lib` の WebView2 の部品（`GliderSim.exe` にも内蔵）は Microsoft の WebView2 SDK のライセンスに従います（`THIRD_PARTY_NOTICES.md`）。
