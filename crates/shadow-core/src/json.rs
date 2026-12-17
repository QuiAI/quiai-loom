//! JSON 解析与字符串转义工具，基于 serde_json 统一实现，避免手写解析器漂移。

use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq)]
pub enum JsonValue {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<JsonValue>),
    Object(HashMap<String, JsonValue>),
}

impl JsonValue {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            JsonValue::String(s) => Some(s.as_str()),
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            JsonValue::Bool(b) => Some(*b),
            _ => None,
        }
    }

    pub fn as_u64(&self) -> Option<u64> {
        match self {
            JsonValue::Number(n) if *n >= 0.0 => Some(*n as u64),
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&[JsonValue]> {
        match self {
            JsonValue::Array(arr) => Some(arr.as_slice()),
            _ => None,
        }
    }

    pub fn get(&self, key: &str) -> Option<&JsonValue> {
        match self {
            JsonValue::Object(map) => map.get(key),
            _ => None,
        }
    }
}

fn from_serde(value: serde_json::Value) -> JsonValue {
    match value {
        serde_json::Value::Null => JsonValue::Null,
        serde_json::Value::Bool(b) => JsonValue::Bool(b),
        serde_json::Value::Number(n) => JsonValue::Number(n.as_f64().unwrap_or(0.0)),
        serde_json::Value::String(s) => JsonValue::String(s),
        serde_json::Value::Array(arr) => {
            JsonValue::Array(arr.into_iter().map(from_serde).collect())
        }
        serde_json::Value::Object(map) => {
            JsonValue::Object(map.into_iter().map(|(k, v)| (k, from_serde(v))).collect())
        }
    }
}

pub fn escape_json_string(input: &str) -> String {
    serde_json::to_string(input).unwrap_or_else(|_| "\"\"".to_string())
}

pub fn parse_json(input: &str) -> Result<JsonValue, String> {
    serde_json::from_str::<serde_json::Value>(input)
        .map(from_serde)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_objects_arrays_and_escapes() {
        let val = parse_json(r#"{"ok":true,"n":42,"s":"a\nb","arr":[1,"x",null]}"#).unwrap();
        assert_eq!(val.get("ok").and_then(JsonValue::as_bool), Some(true));
        assert_eq!(val.get("n").and_then(JsonValue::as_u64), Some(42));
        assert_eq!(val.get("s").and_then(JsonValue::as_str), Some("a\nb"));
        assert_eq!(
            val.get("arr").and_then(JsonValue::as_array).map(<[_]>::len),
            Some(3)
        );
        assert_eq!(escape_json_string("a\"b\nc"), r#""a\"b\nc""#);
    }

    #[test]
    fn rejects_invalid_json() {
        assert!(parse_json("{bad").is_err());
    }

    #[test]
    fn decodes_json_unicode_surrogate_pairs() {
        assert_eq!(
            parse_json(r#""\ud83e\uddea""#).unwrap().as_str(),
            Some("🧪")
        );
    }

    #[test]
    fn large_overlap_response_preserves_unicode_and_escapes() {
        let label = "分支\\路径/🧪\n".repeat(16);
        let row = escape_json_string(&label);
        let raw = format!("[{}]", vec![row; 10_000].join(","));
        let parsed = parse_json(&raw).unwrap();
        let rows = parsed.as_array().unwrap();
        assert_eq!(rows.len(), 10_000);
        assert!(rows.iter().all(|v| v.as_str() == Some(label.as_str())));
    }

    #[test]
    fn parses_ipc_response_and_escapes_strings() {
        let raw = r##"{"id":"1","ok":true,"result":{"summary":{"errorCount":2},"compactText":"# src/App.vue (2E)\n12:5 [TS2322] bad"}}"##;
        let v = parse_json(raw).expect("valid json");
        assert_eq!(v.get("ok").and_then(|x| x.as_bool()), Some(true));
        let err_count = v
            .get("result")
            .and_then(|r| r.get("summary"))
            .and_then(|s| s.get("errorCount"))
            .and_then(|n| n.as_u64());
        assert_eq!(err_count, Some(2));
        assert_eq!(escape_json_string("a\"b\nc"), "\"a\\\"b\\nc\"");
    }
}
