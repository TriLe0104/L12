"use client";

import { useEffect, useMemo, useState, type FormEvent, type PointerEvent } from "react";

import { flushLoot, noteLootPoints, useLoot } from "@/lib/loot-client";
import {
  createMarket,
  loadBoard,
  payoutShare,
  placeBet,
  settleMarket,
  yesPrice,
  type PredictBoard,
  type PredictMarket,
} from "@/lib/predict";

import "./predict.css";

function pct(price: number) {
  return Math.round(price * 100);
}

function when(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function Spark({ history }: { history: { t: number; p: number }[] }) {
  const pts = history.length ? history : [{ t: 0, p: 0.5 }];
  const t0 = pts[0].t;
  const t1 = Math.max(pts[pts.length - 1].t, t0 + 1);
  const d = pts
    .map((pt, index) => {
      const x = ((pt.t - t0) / (t1 - t0)) * 80;
      const y = (1 - pt.p) * 24 + 2;
      return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  const stroke = pts[pts.length - 1].p >= pts[0].p ? "#14804a" : "var(--signal)";
  return (
    <svg className="predict-spark" viewBox="0 0 80 28" aria-hidden="true">
      <path d={d} fill="none" stroke={stroke} strokeWidth="1.6" />
    </svg>
  );
}

function PriceChart({ history }: { history: { t: number; p: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 640;
  const height = 240;
  const pad = { l: 36, r: 12, t: 14, b: 22 };
  const pts = history.length ? history : [{ t: Date.now(), p: 0.5 }];
  const t0 = pts[0].t;
  const t1 = Math.max(pts[pts.length - 1].t, t0 + 1);
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const xOf = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * innerW;
  const yOf = (p: number) => pad.t + (1 - Math.min(1, Math.max(0, p))) * innerH;
  const line =
    pts.length === 1
      ? `M ${pad.l} ${yOf(pts[0].p)} L ${pad.l + innerW} ${yOf(pts[0].p)}`
      : pts.map((pt, index) => `${index ? "L" : "M"} ${xOf(pt.t).toFixed(1)} ${yOf(pt.p).toFixed(1)}`).join(" ");
  const lastX = pts.length === 1 ? pad.l + innerW : xOf(pts[pts.length - 1].t);
  const area = `${line} L ${lastX.toFixed(1)} ${pad.t + innerH} L ${pad.l} ${pad.t + innerH} Z`;
  const active = hover == null ? pts.length - 1 : hover;
  const point = pts[active];

  function move(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const viewX = ((event.clientX - rect.left) / rect.width) * width;
    let best = 0;
    let bestDist = Infinity;
    pts.forEach((pt, index) => {
      const dist = Math.abs(xOf(pt.t) - viewX);
      if (dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    });
    setHover(best);
  }

  return (
    <div className="predict-chart-wrap">
      <svg
        className="predict-chart"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`YES price ${pct(point.p)} percent`}
        onPointerMove={move}
        onPointerLeave={() => setHover(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((mark) => (
          <g key={mark}>
            <line x1={pad.l} x2={width - pad.r} y1={yOf(mark)} y2={yOf(mark)} stroke="var(--rule)" strokeWidth="1" />
            <text x={pad.l - 6} y={yOf(mark) + 3} textAnchor="end" fill="var(--steel)" fontSize="11">
              {Math.round(mark * 100)}
            </text>
          </g>
        ))}
        <path d={area} fill="rgba(20, 128, 74, 0.16)" />
        <path d={line} fill="none" stroke="#14804a" strokeWidth="2.2" />
        <circle cx={pts.length === 1 ? pad.l + innerW / 2 : xOf(point.t)} cy={yOf(point.p)} r="4" fill="#14804a" />
      </svg>
      <p className="predict-meta">
        {hover == null ? "YES chance from the points on each side." : `${pct(point.p)}% · ${when(new Date(point.t).toISOString())}`}
      </p>
    </div>
  );
}

function statusLabel(market: PredictMarket) {
  if (market.status === "void") return "Void · stakes returned";
  if (market.status === "resolved") return market.outcome === "yes" ? "Settled YES" : "Settled NO";
  if (!market.betting_open) return "Betting closed";
  return "Open";
}

export default function PredictPage() {
  const loot = useLoot();
  const [board, setBoard] = useState<PredictBoard | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [side, setSide] = useState<"yes" | "no">("yes");
  const [stake, setStake] = useState("50");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [closes, setCloses] = useState("");

  useEffect(() => {
    let cancel = false;
    loadBoard()
      .then((next) => {
        if (cancel) return;
        setBoard(next);
        noteLootPoints(next.points);
        setSelectedId((current) => current ?? next.markets[0]?.id ?? null);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(err instanceof Error ? err.message : "Could not load markets");
      });
    return () => {
      cancel = true;
    };
  }, []);

  const market = board?.markets.find((row) => row.id === selectedId) ?? board?.markets[0] ?? null;
  const seed = board?.seed ?? 250;
  const points = board?.points ?? loot.points;
  const stakeN = Math.max(0, Math.floor(Number(stake) || 0));
  const preview = useMemo(() => {
    if (!market || stakeN < 1) return null;
    const yes = market.yes_points + (side === "yes" ? stakeN : 0);
    const no = market.no_points + (side === "no" ? stakeN : 0);
    const mine = (side === "yes" ? market.mine.yes : market.mine.no) + stakeN;
    const sideTotal = side === "yes" ? yes : no;
    const other = side === "yes" ? no : yes;
    return {
      price: yesPrice(yes, no, seed),
      payout: payoutShare(mine, sideTotal, other),
    };
  }, [market, seed, side, stakeN]);

  function applyBoard(next: PredictBoard, id = selectedId) {
    setBoard(next);
    noteLootPoints(next.points);
    if (id) setSelectedId(id);
  }

  async function refresh(id = selectedId) {
    const next = await loadBoard();
    applyBoard(next, id);
  }

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const closesAt = closes ? new Date(closes).toISOString() : null;
      const created = await createMarket({ title, detail, closes_at: closesAt });
      setTitle("");
      setDetail("");
      setCloses("");
      setCreating(false);
      await refresh(created.market.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not open the market");
    } finally {
      setBusy(false);
    }
  }

  async function onBet(event: FormEvent) {
    event.preventDefault();
    if (!market || stakeN < 1) return;
    setBusy(true);
    setError(null);
    try {
      await flushLoot();
      await placeBet(market.id, side, stakeN);
      await refresh(market.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not place the bet");
    } finally {
      setBusy(false);
    }
  }

  async function onSettle(outcome: "yes" | "no" | "void") {
    if (!market) return;
    setBusy(true);
    setError(null);
    try {
      await flushLoot();
      await settleMarket(market.id, outcome);
      await refresh(market.id);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not settle the market");
    } finally {
      setBusy(false);
    }
  }

  const first = market?.history[0]?.p ?? market?.price ?? 0.5;
  const last = market?.history[market.history.length - 1]?.p ?? market?.price ?? 0.5;
  const delta = Math.round((last - first) * 100);

  return (
    <div className="predict-page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Prediction</h1>
          <p className="page-sub">
            Bet the points you earn. The price is the chance YES wins. When a manager settles it, the winning side splits the pool.
          </p>
        </div>
        <div className="head-tools">
          <span className="predict-points">{points.toLocaleString()} pts</span>
          <button type="button" className="btn" onClick={() => setCreating((open) => !open)}>
            {creating ? "Close" : "New market"}
          </button>
        </div>
      </header>

      {creating ? (
        <div className="predict-create">
          <form onSubmit={onCreate}>
            <label>
              Question
              <input value={title} maxLength={140} onChange={(event) => setTitle(event.target.value)} required />
            </label>
            <label>
              Detail
              <input value={detail} maxLength={400} onChange={(event) => setDetail(event.target.value)} />
            </label>
            <label>
              Close betting
              <input type="datetime-local" value={closes} onChange={(event) => setCloses(event.target.value)} />
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy || title.trim().length < 4}>
              Open market
            </button>
          </form>
        </div>
      ) : null}

      {error ? <p className="predict-error" role="alert">{error}</p> : null}

      {!board ? (
        <p className="page-sub">Loading markets…</p>
      ) : (
        <div className="predict-layout">
          <div className="predict-list">
            {board.markets.map((row) => (
              <button
                key={row.id}
                type="button"
                className="predict-row"
                data-on={row.id === market?.id ? "true" : "false"}
                onClick={() => {
                  setSelectedId(row.id);
                  setError(null);
                }}
              >
                <span className="predict-row-copy">
                  <b>{row.title}</b>
                  <small>{statusLabel(row)} · {row.volume.toLocaleString()} pts</small>
                </span>
                <span className="predict-quote">
                  <strong>{pct(row.price)}%</strong>
                  <Spark history={row.history} />
                </span>
              </button>
            ))}
          </div>

          {market ? (
            <section className="predict-detail">
              <div className="predict-summary">
                <p className="predict-kicker">{market.creator_name || "Market"}</p>
                <h2>{market.title}</h2>
                {market.detail ? <p>{market.detail}</p> : null}
                <div className="predict-flags">
                  <span className="predict-flag" data-tone={market.outcome ?? undefined}>
                    {statusLabel(market)}
                  </span>
                  <span className="predict-flag">YES {market.yes_points.toLocaleString()} pts</span>
                  <span className="predict-flag">NO {market.no_points.toLocaleString()} pts</span>
                  {market.closes_at ? <span className="predict-flag">Closes {when(market.closes_at)}</span> : null}
                </div>
                <div className="predict-readout">
                  <b>{pct(last)}%</b>
                  <span data-dir={delta > 0 ? "up" : delta < 0 ? "down" : undefined}>
                    {delta > 0 ? `+${delta}` : delta} since open
                  </span>
                </div>
              </div>
              <PriceChart history={market.history} />

              <div className="predict-stage">
                <div className="predict-position">
                  <p className="predict-kicker">Your stake</p>
                  <p>
                    {market.status === "void"
                      ? "Stakes on this market were returned."
                      : market.mine.yes + market.mine.no === 0
                        ? "You have no stake on this market."
                        : `YES ${market.mine.yes.toLocaleString()} pts pays ${market.mine.payout_yes.toLocaleString()}. NO ${market.mine.no.toLocaleString()} pts pays ${market.mine.payout_no.toLocaleString()}.`}
                  </p>
                  <div className="predict-trades">
                    <p className="predict-kicker">Trades</p>
                    {market.trades.length === 0 ? (
                      <p className="predict-meta">No bets yet. The price sits at 50%.</p>
                    ) : (
                      <ul>
                        {market.trades.map((trade) => (
                          <li key={trade.id}>
                            <span>
                              {trade.user_name || "Someone"} bought {trade.side.toUpperCase()} · {trade.points.toLocaleString()} pts
                            </span>
                            <b>{pct(trade.price)}%</b>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                <form className="predict-ticket" onSubmit={onBet}>
                  <div className="predict-sides">
                    <button type="button" className="predict-side" data-side="yes" data-on={side === "yes" ? "true" : "false"} onClick={() => setSide("yes")}>
                      YES {pct(yesPrice(market.yes_points, market.no_points, seed))}%
                    </button>
                    <button type="button" className="predict-side" data-side="no" data-on={side === "no" ? "true" : "false"} onClick={() => setSide("no")}>
                      NO {pct(1 - yesPrice(market.yes_points, market.no_points, seed))}%
                    </button>
                  </div>
                  <label>
                    Stake
                    <input
                      inputMode="numeric"
                      value={stake}
                      onChange={(event) => setStake(event.target.value.replace(/[^\d]/g, ""))}
                      aria-label="Stake in points"
                    />
                  </label>
                  <div className="predict-chips">
                    {[10, 50, 100].map((amount) => (
                      <button key={amount} type="button" onClick={() => setStake(String(amount))}>
                        {amount}
                      </button>
                    ))}
                    <button type="button" onClick={() => setStake(String(Math.max(1, points)))} disabled={points < 1}>
                      All
                    </button>
                  </div>
                  <p className="predict-payout">
                    {preview
                      ? `If ${side.toUpperCase()} wins, your ${side.toUpperCase()} stake returns ${preview.payout.toLocaleString()} pts at today's pool. Price moves to ${pct(preview.price)}%.`
                      : "Enter a stake of at least 1 point."}
                  </p>
                  <button type="submit" className="btn btn-primary" disabled={busy || !market.betting_open || stakeN < 1 || stakeN > points}>
                    {market.betting_open ? `Buy ${side.toUpperCase()}` : "Betting closed"}
                  </button>
                  {board.can_resolve && market.status === "open" ? (
                    <div className="predict-settle">
                      <button type="button" onClick={() => onSettle("yes")} disabled={busy}>
                        YES wins
                      </button>
                      <button type="button" onClick={() => onSettle("no")} disabled={busy}>
                        NO wins
                      </button>
                      <button type="button" onClick={() => onSettle("void")} disabled={busy}>
                        Void
                      </button>
                    </div>
                  ) : null}
                </form>
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
