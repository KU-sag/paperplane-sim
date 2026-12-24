# GliderSim

```powershell
cd $HOME\Documents
git clone https://github.com/KU-sag/paperplane-sim.git
```

規定は「初速 0、投下角 0～−90°、どの2点間も 200 mm 以下」を想定し、素材（バルサ・ケント紙・スチレンペーパー）とおもり（ゼムクリップ）は部位ごとに選びます。

## 計算方式

| 方式 | - |
|---|---|
| 標準 | 渦格子法と薄翼理論、一般的な目安の値 |
| 動的失速 | 平板と反り板の風洞データ（揚力と抗力）に、失速の時間遅れを加えたもの（時定数は仮の値） |
| 低速実験 | 平板と反り板の低レイノルズ数の風洞データ（揚力・抗力・力のかかる前後位置）に合わせたもの |

運動は 6 自由度で、付加質量と地面効果を含みます。

## 計算エンジンの補正用いた論文


1. Okamoto, M., Ebina, K. (2016). Effectiveness of Large-Camber Circular Arc Airfoil at Very Low Reynolds Numbers. *Transactions of the Japan Society for Aeronautical and Space Sciences*, 59(5), 295–304. https://www.jstage.jst.go.jp/article/tjsass/59/5/59_T-15-69/_article — 平板と円弧反り板の二次元の値（Re 1,000～10,000）。Fig. 4～8 から最小抗力、揚抗曲線、剥離が広がりはじめる揚力を読み取った
2. Koning, W. J. F., Romander, E. A., Johnson, W. (2018). Low Reynolds Number Airfoil Evaluation for the Mars Helicopter Rotor. NASA. https://ntrs.nasa.gov/citations/20180008702 — Fig. 12～17 に引用された有限翼のデータ（Re 11,000～21,000）から、失速の揚力と失速後の揚力を決めた。引用元は次の 3 と、Okamoto ほか（1996）。後者は原論文を確認していない
3. Laitone, E. V. (1997). Wind tunnel tests of wings at Reynolds numbers below 70 000. *Experiments in Fluids*, 23, 405–409. https://doi.org/10.1007/s003480050128
4. Goman, M., Khrabrov, A. (1994). State-space representation of aerodynamic characteristics of an aircraft at high angles of attack. *Journal of Aircraft*, 31(5).
5. Ayancik, F., Mulleners, K. (2022). All you need is time to generalise the Goman–Khrabrov dynamic stall model. *Journal of Fluid Mechanics*, 942, R8. https://doi.org/10.1017/jfm.2022.381
6. Li, H., Goodwill, T., Wang, Z. J., Ristroph, L. (2022). Centre of mass location, flight modes, stability and dynamic modelling of gliders. *Journal of Fluid Mechanics*, 937, A6. https://doi.org/10.1017/jfm.2022.89 — 平板の圧力中心の実測（Re 2,000～4,000、迎角 0～90°）


## ライセンス

MIT（`LICENSE`）。このソフトウェアは「現状のまま」提供され、作者と貢献者は、その利用や結果（計算結果、作った機体、競技の成績などを含む）について一切の責任を負いません。`desktop/lib` の WebView2 の部品（`GliderSim.exe` にも内蔵）は Microsoft の WebView2 SDK のライセンスに従います（`THIRD_PARTY_NOTICES.md`）。
