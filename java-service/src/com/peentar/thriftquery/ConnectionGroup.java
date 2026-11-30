package com.peentar.thriftquery;

import java.util.Locale;

/** Organization labels only: never credentials or an access-control policy. */
public record ConnectionGroup(String id, String name) {
    public ConnectionGroup {
        validId(id);
        name = validName(name);
    }
    static String validId(String id) {
        if (id == null || !id.matches("[a-zA-Z0-9_-]{1,100}")) throw new IllegalArgumentException("ID group tidak valid.");
        return id;
    }
    static String validName(String name) {
        if (name == null || name.codePoints().anyMatch(Character::isISOControl)) throw new IllegalArgumentException("Nama group tidak valid.");
        String value = name.strip();
        if (value.isBlank() || value.length() > 80) throw new IllegalArgumentException("Nama group wajib 1–80 karakter.");
        return value;
    }
    static String nameKey(String name) { return validName(name).toLowerCase(Locale.ROOT); }
    public String toJson() { return "{\"id\":" + JsonUtil.quote(id) + ",\"name\":" + JsonUtil.quote(name) + "}"; }
}
