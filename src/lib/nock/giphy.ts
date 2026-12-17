const KEY =
  (import.meta.env.VITE_GIPHY_API_KEY as string | undefined)?.trim() || "hpvZycW22qCjn5cRM1xtWB8NKq4dQ2My";

export type GifPick = { id: string; preview: string; url: string; w: number; h: number };

type GiphyImage = { url?: string; width?: string; height?: string };
type GiphyGif = { id?: string; images?: { fixed_width?: GiphyImage; fixed_width_small?: GiphyImage } };

export async function searchGifs(query: string): Promise<GifPick[]> {
  const q = query.trim().slice(0, 50);
  const params = new URLSearchParams({ api_key: KEY, limit: "18", rating: "g", bundle: "messaging_non_clips" });
  if (q) params.set("q", q);
  const res = await fetch(`https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}?${params}`);
  if (!res.ok) return [];
  const body = (await res.json()) as { data?: GiphyGif[] };
  return (body.data ?? []).flatMap((gif) => {
    if (!gif.id || !/^[A-Za-z0-9]+$/.test(gif.id)) return [];
    const small = gif.images?.fixed_width_small;
    const full = gif.images?.fixed_width;
    const preview = (small?.url || full?.url || "").split("?")[0];
    if (!preview.startsWith("https://")) return [];
    return [
      {
        id: gif.id,
        preview,
        url: `https://media.giphy.com/media/${gif.id}/200w.gif`,
        w: Number(full?.width) || 200,
        h: Number(full?.height) || 200,
      },
    ];
  });
}
