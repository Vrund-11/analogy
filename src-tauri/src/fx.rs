//! Fiat reference rates, independent of brokerage and cryptocurrency integrations.
use serde::{Deserialize, Serialize};
use std::{collections::{HashMap, HashSet}, time::{Duration, Instant}};
use tauri::State;

const FRESH: Duration = Duration::from_secs(60);
pub(crate) type Fx = (HashMap<String, f64>, HashMap<String, String>);

#[derive(Default)]
pub struct FxState {
    cache: tokio::sync::Mutex<Cache>,
}

#[derive(Default)]
struct Cache {
    base: String,
    rates: Option<(Instant, Fx)>,
    fiat: Option<HashSet<String>>,
}

#[derive(Serialize)]
pub struct Rates {
    base: String,
    // Compatibility with the existing converter model until the trading removal.
    crypto: HashMap<String, f64>,
    fx: HashMap<String, f64>,
    dates: HashMap<String, String>,
    failed: Vec<String>,
}

pub(crate) fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().timeout(Duration::from_secs(15))
        .user_agent("Crest").build().map_err(net)
}

pub(crate) fn net(e: reqwest::Error) -> String {
    format!("network:{}", e.without_url())
}

pub(crate) async fn send_json<T: for<'de> Deserialize<'de>>(req: reqwest::RequestBuilder) -> Result<T, String> {
    let res = req.send().await.map_err(net)?;
    match res.status().as_u16() {
        200..=299 => res.json::<T>().await.map_err(|e| format!("network:unreadable response ({})", e.without_url())),
        401 => Err("unauthorized".into()),
        403 => Err("forbidden".into()),
        429 => Err("rate".into()),
        code => Err(format!("network:HTTP {code}")),
    }
}

#[derive(Deserialize)]
struct Currency {
    iso_code: String,
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Deserialize)]
pub(crate) struct Row {
    date: String,
    quote: String,
    rate: f64,
}

fn valid_base(base: &str) -> bool {
    base.len() == 3 && base.bytes().all(|b| b.is_ascii_alphabetic())
}

pub(crate) async fn fiat_rates(client: &reqwest::Client, base: &str, fiat: &mut Option<HashSet<String>>) -> Result<Fx, String> {
    if !valid_base(base) { return Err("invalid-currency".into()); }
    if fiat.is_none() {
        let list = send_json::<Vec<Currency>>(client.get("https://api.frankfurter.dev/v2/currencies")).await?;
        *fiat = Some(list.into_iter().filter(|c| c.kind == "currency").map(|c| c.iso_code).collect());
    }
    let rows = send_json::<Vec<Row>>(client.get(format!("https://api.frankfurter.dev/v2/rates?base={base}"))).await?;
    Ok(keep_fiat(rows, fiat.as_ref().unwrap()))
}

pub(crate) fn keep_fiat(rows: Vec<Row>, fiat: &HashSet<String>) -> Fx {
    let rows: Vec<Row> = rows.into_iter().filter(|r| fiat.contains(&r.quote) && r.rate.is_finite() && r.rate > 0.0).collect();
    let dates = rows.iter().map(|r| (r.quote.clone(), r.date.clone())).collect();
    (rows.into_iter().map(|r| (r.quote, r.rate)).collect(), dates)
}

#[tauri::command]
pub async fn currency_rates(base: String, state: State<'_, FxState>) -> Result<Rates, String> {
    if !valid_base(&base) { return Err("invalid-currency".into()); }
    let base = base.to_uppercase();
    let mut cache = state.cache.lock().await;
    if cache.base != base {
        // The currency-code catalogue is independent of the base.
        cache.base = base.clone();
        cache.rates = None;
    }
    let mut failed = Vec::new();
    if cache.rates.as_ref().is_none_or(|(at, _)| at.elapsed() > FRESH) {
        match fiat_rates(&client()?, &base, &mut cache.fiat).await {
            Ok(rates) => cache.rates = Some((Instant::now(), rates)),
            Err(_) => failed.push("frankfurter".into()),
        }
    }
    let (fx, dates) = cache.rates.as_ref().map(|(_, rates)| rates.clone()).unwrap_or_default();
    Ok(Rates { base, crypto: HashMap::new(), fx, dates, failed })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_three_letter_base_codes() {
        assert!(valid_base("INR"));
        assert!(valid_base("usd"));
        assert!(!valid_base("EUR&x=1"));
        assert!(!valid_base("12A"));
    }
    #[test]
    fn excludes_non_fiat_and_invalid_rates() {
        let rows: Vec<Row> = serde_json::from_str(r#"[{"date":"2026-11-09","quote":"INR","rate":100},{"date":"2026-11-09","quote":"BTC","rate":0.00001},{"date":"2026-11-09","quote":"USD","rate":0}]"#).unwrap();
        let fiat = ["INR", "USD"].map(String::from).into();
        let (rates, dates) = keep_fiat(rows, &fiat);
        assert_eq!(rates, HashMap::from([("INR".into(), 100.0)]));
        assert_eq!(dates["INR"], "2026-11-09");
    }
}
