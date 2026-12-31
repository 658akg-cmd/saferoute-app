# SafeRoute Safety Scoring Methodology & Validation Status

## 1. Transparent Scoring Model

Each pedestrian route is segmented into `100 m` segments (`analyze_route_safety.js`). For every segment with sufficient mapped infrastructure coverage (`>= 40%`), `score_route_safety.js` computes a bounded `0–100` score:

$$\text{Score}_{\text{seg}} = \text{clamp}_{0..100}\left(50 + \sum_{i} w_i \cdot d(r_i)\right)$$

where $d(r)$ is a linear spatial distance-decay factor within buffer radius $R$ (`50 m` for street features, `250 m` for emergency facilities):
- $d(r) = 1.0$ for $r \le 0.5R$
- $d(r) = 1.0 - 0.5 \cdot \left(\frac{r}{R} - 0.5\right)$ for $0.5R < r \le R$ (decays smoothly to `0.75` at the buffer edge).

When a region has `< 40%` local infrastructure coverage (e.g., unmapped corridors in Raichur), SafeRoute **does not fabricate a numeric score** — it returns `combinedScore: null` and displays **"Not enough data"**.

## 2. Weight Table & Literature Grounding

| Feature Category | Night Weight (Cap) | Day Weight (Cap) | Buffer | Domain Justification (Heuristic Priors) |
|---|---:|---:|---:|---|
| Streetlights | `+10 / unit` (`+25`) | `+3 / unit` (`+8`) | `50 m` | CPTED natural surveillance; Welsh & Farrington (2008) meta-analysis found ~20–21% crime reduction in improved lighting areas. |
| Unlit segment (0 lights) | `-15` | `0` | `50 m` | Absence of nighttime visibility is the primary pedestrian night-risk driver in urban safety audits (Safetipin / UN-Habitat). |
| Police station | `+12` (`+15`) | `+12` (`+15`) | `250 m` | Institutional guardianship & rapid-response proximity (UN-Habitat Safer Cities). |
| Hospital / Fire / Ambulance | `+8` (`+12`) | `+8` (`+12`) | `250 m` | Emergency medical response accessibility. |
| Clinic | `+4` (`+10`) | `+4` (`+10`) | `250 m` | Secondary medical access and active daytime/evening footfall. |
| Mapped hazard | `-20 / unit` (`-35`) | `-20 / unit` (`-35`) | `50 m` | Direct physical/safety hazards mapped in OSM/pilot audits. |
| Construction zone | `-15 / unit` (`-30`) | `-15 / unit` (`-30`) | `50 m` | Sidewalk obstruction and forced carriageway walking (IRC:103-2012). |
| Poor road surface | `-10 / unit` (`-20`) | `-10 / unit` (`-20`) | `50 m` | Slip/trip and poor drainage risk (IRC:103-2012). |
| Live severe / moderate rain | `-8` / `-4` | `-8` / `-4` | Route | Real-time Open-Meteo precipitation & waterlogging risk penalty. |

## 3. Multi-Objective Route Preference

Route recommendation balances walking time $T(R)$ and safety risk $S(R) = 100 - \text{Score}(R)$ using the user's preference slider ($\alpha + \beta = 1$, default $\alpha = 0.30, \beta = 0.70$):

$$\text{Cost}(R) = \alpha \cdot T_{\text{norm}}(R) + \beta \cdot S_{\text{norm}}(R)$$

## 4. Validation Status & Known Limitations (Honest Assessment)

- **Current status — Heuristic / Literature-Informed Priors:** The exact integer weights (`+10`, `+12`, `-20`, etc.) are **domain-informed heuristic priors**, *not* empirically fitted from official police FIR or municipal accident records (which are not publicly available at street-segment resolution in India).
- **Caps prevent runaway inflation:** Every positive and negative term is capped (e.g., `+25` max for streetlights) so a dense cluster of one feature cannot mask an active hazard or road blockage.
- **Hard constraints override averages:** Verified road blockages and severe segments (`score < 50`) trigger explicit alerts so a high average score never hides a dangerous bottleneck.
- **Planned Empirical Calibration:** Once sufficient field feedback is collected, weights should be calibrated via ordinal logistic regression against pedestrian safety ratings (e.g., Safetipin-style night walk audits) and verified with a $\pm 25\%$ sensitivity analysis on route ranking stability.
