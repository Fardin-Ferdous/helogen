-- 0031: forex price feed (Step 7). GBPUSD, USDJPY and USOIL used the removed practice price source (0021 switched
-- them off). They now point at TraderMade (OIL is its name for US crude). They stay switched off: staff turn them on
-- on the Markets page once TRADERMADE_API_KEY is set. Only rows nobody changed since 0021 are touched.
UPDATE market_symbols SET provider = 'tradermade', updated_at = now()
 WHERE provider = 'demo' AND symbol IN ('GBPUSD', 'USDJPY') AND source_symbol = symbol;
UPDATE market_symbols SET provider = 'tradermade', source_symbol = 'OIL', updated_at = now()
 WHERE provider = 'demo' AND symbol = 'USOIL' AND source_symbol = 'USOIL';
