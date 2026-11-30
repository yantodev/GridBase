package com.peentar.thriftquery;

/** Encrypted document payload; summaries deliberately exclude SQL. */
public record SavedConsole(String id, String name, String sql, String connectionId, long revision, long updatedAt) {
    static final long MAX_REVISION = 9_007_199_254_740_990L;
    public SavedConsole {
        validId(id);
        if (name == null || name.codePoints().anyMatch(Character::isISOControl)) throw new IllegalArgumentException("Nama console tidak valid.");
        name = name.strip();
        if (name.isEmpty() || name.length() > 80 || sql == null || sql.length() > 20_000 || sql.indexOf('\0') >= 0) throw new IllegalArgumentException("Console tidak valid.");
        // Reject malformed UTF-16 rather than replacing characters during encryption.
        StrictJson.parse(JsonUtil.quote(name)); StrictJson.parse(JsonUtil.quote(sql));
        if (connectionId != null) validId(connectionId);
        if (revision < 1 || revision > MAX_REVISION || updatedAt < 0) throw new IllegalArgumentException("Revisi console tidak valid.");
    }
    static String validId(String id) {
        if (id == null || !id.matches("[a-zA-Z0-9_-]{1,100}")) throw new IllegalArgumentException("ID console tidak valid.");
        return id;
    }
    public String summaryJson() {
        return "{\"id\":" + JsonUtil.quote(id) + ",\"name\":" + JsonUtil.quote(name) + ",\"connectionId\":" + JsonUtil.quote(connectionId)
                + ",\"revision\":" + revision + ",\"updatedAt\":" + updatedAt + "}";
    }
    public String toJson() { return summaryJson().substring(0, summaryJson().length()-1) + ",\"sql\":" + JsonUtil.quote(sql) + "}"; }
    static SavedConsole fromJson(String json) {
        var value = StrictJson.object(json);
        return new SavedConsole(value.get("id").getAsString(), value.get("name").getAsString(), value.get("sql").getAsString(),
                value.get("connectionId").isJsonNull() ? null : value.get("connectionId").getAsString(), value.get("revision").getAsLong(), value.get("updatedAt").getAsLong());
    }
    @Override public String toString() { return "SavedConsole[redacted]"; }
    public static final class NotFound extends RuntimeException { NotFound() { super("Console tidak ditemukan."); } }
    public static final class Conflict extends RuntimeException { Conflict() { super("Console telah berubah. Muat versi server atau simpan sebagai console baru."); } }
}
