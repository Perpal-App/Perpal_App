import { useEffect, useState } from 'react';

/**
 * Whether a market logo needs a dark plate to be seen on the light theme, decided from the logo
 * itself rather than from a list of symbols.
 *
 * Phoenix publishes its marks as SVG for a dark interface, and a few (NEAR, XRP, WLD, TAO, HYPE) are
 * drawn only in white or a very light colour, which vanishes on a light row. The SVG is read once,
 * every fill, stroke, and gradient colour in it is collected, and the logo is plated only when every
 * one of them is light (relative luminance above 0.45): a mark with any dark or saturated part, or
 * with its own disc, is left as it is. Logos with no explicit colour draw in black and need nothing.
 *
 * The verdict is cached per URL for the session and shared by every row; files over 256 KB, failed
 * reads, and anything that is not SVG get no plate.
 */
const LIGHT_LUMINANCE = 0.45;
const MAX_BYTES = 256 * 1024;
const verdicts = new Map<string, boolean>();
const pending = new Map<string, Promise<boolean>>();

export function useLogoNeedsPlate(url: string): boolean {
  const [needs, setNeeds] = useState(() => verdicts.get(url) ?? false);
  useEffect(() => {
    const known = verdicts.get(url);
    if (known !== undefined) {
      setNeeds(known);
      return undefined;
    }
    let active = true;
    void judge(url).then((value) => {
      if (active) setNeeds(value);
    });
    return () => {
      active = false;
    };
  }, [url]);
  return needs;
}

function judge(url: string): Promise<boolean> {
  if (!url.toLowerCase().split('?')[0]?.endsWith('.svg')) return Promise.resolve(false);
  const inFlight = pending.get(url);
  if (inFlight !== undefined) return inFlight;
  const request = fetch(url)
    .then(async (response) => {
      if (!response.ok) return false;
      const text = await response.text();
      return text.length <= MAX_BYTES && allLight(text);
    })
    .catch(() => false)
    .then((value) => {
      verdicts.set(url, value);
      pending.delete(url);
      return value;
    });
  pending.set(url, request);
  return request;
}

const COLOUR = /(?:fill|stroke|stop-color)\s*[=:]\s*["']?\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|white|black)/giu;

function allLight(svg: string): boolean {
  let seen = false;
  for (const match of svg.matchAll(COLOUR)) {
    const value = luminance(match[1] ?? '');
    if (value === null) continue;
    seen = true;
    if (value <= LIGHT_LUMINANCE) return false;
  }
  return seen;
}

function luminance(colour: string): number | null {
  const lower = colour.toLowerCase();
  let rgb: number[];
  if (lower === 'white') rgb = [255, 255, 255];
  else if (lower === 'black') rgb = [0, 0, 0];
  else if (lower.startsWith('rgb')) {
    rgb = (lower.match(/[\d.]+/gu) ?? []).slice(0, 3).map(Number);
  } else {
    let hex = lower.slice(1);
    if (hex.length === 3 || hex.length === 4) hex = [...hex.slice(0, 3)].map((c) => c + c).join('');
    hex = hex.slice(0, 6);
    if (hex.length !== 6) return null;
    rgb = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  }
  if (rgb.length !== 3 || rgb.some((v) => !Number.isFinite(v))) return null;
  const [r = 0, g = 0, b = 0] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
