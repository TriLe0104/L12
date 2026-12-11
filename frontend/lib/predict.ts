import { API_BASE, ApiError, getToken } from "@/lib/api";

export type PredictTrade = {
  id: string;
  market_id: string;
  user_name: string;
  side: "yes" | "no";
  points: number;
  price: number;
  created_at: string | null;
};

export type PredictMarket = {
  id: string;
  title: string;
  detail: string;
  status: "open" | "resolved" | "void";
  outcome: "yes" | "no" | null;
  yes_points: number;
  no_points: number;
  price: number;
  volume: number;
  closes_at: string | null;
  created_at: string | null;
  resolved_at: string | null;
  creator_name: string;
  history: { t: number; p: number }[];
  betting_open: boolean;
  mine: { yes: number; no: number; payout_yes: number; payout_no: number };
  trades: PredictTrade[];
};

export type PredictBoard = {
  points: number;
  can_resolve: boolean;
  seed: number;
  markets: PredictMarket[];
};

export function yesPrice(yes: number, no: number, seed: number) {
  return (seed + yes) / (seed * 2 + yes + no);
}

/** Points `mine` gets back if its side wins at the current pools. */
export function payoutShare(mine: number, sideTotal: number, otherTotal: number) {
  if (mine <= 0 || sideTotal <= 0) return 0;
  return Math.floor((mine * (sideTotal + otherTotal)) / sideTotal);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* ignore */
    }
    throw new ApiError(res.status, detail);
  }
  return (await res.json()) as T;
}

export function loadBoard() {
  return request<PredictBoard>("/api/predict");
}

export function createMarket(body: { title: string; detail: string; closes_at: string | null }) {
  return request<{ market: PredictMarket }>("/api/predict", { method: "POST", body: JSON.stringify(body) });
}

export function placeBet(id: string, side: "yes" | "no", points: number) {
  return request<{ points: number; market: PredictMarket; trade: PredictTrade }>(`/api/predict/${id}/bet`, {
    method: "POST",
    body: JSON.stringify({ side, points }),
  });
}

export function settleMarket(id: string, outcome: "yes" | "no" | "void") {
  return request<{ points: number; market: PredictMarket; paid: number }>(`/api/predict/${id}/resolve`, {
    method: "POST",
    body: JSON.stringify({ outcome }),
  });
}
