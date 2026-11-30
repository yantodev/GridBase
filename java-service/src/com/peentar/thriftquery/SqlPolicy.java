package com.peentar.thriftquery;

import java.util.regex.Pattern;

public final class SqlPolicy {
    private static final Pattern SQL_START = Pattern.compile(
            "^(select|with|show|describe|desc|explain|create|insert|update|delete|merge|alter|drop|truncate)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern CLIENT_COMMAND = Pattern.compile("(^|[\\r\\n])\\s*!");
    private static final Pattern DOLLAR = Pattern.compile("\\$(?:[A-Za-z_][A-Za-z0-9_]*)?\\$");
    private SqlPolicy() { }

    private record Scan(String masked, String uncommented, boolean valid) { }
    /** One bounded pass; quoted content is masked without moving token offsets. */
    private static Scan scan(String sql, boolean dollarQuotes) {
        StringBuilder masked = new StringBuilder(), uncommented = new StringBuilder();
        boolean valid = true;
        for (int i=0; i<sql.length();) {
            int start=i; char c=sql.charAt(i); boolean comment=false, quoted=false;
            if (sql.startsWith("--",i)) {
                comment=true;i+=2;while(i<sql.length() && sql.charAt(i)!='\r' && sql.charAt(i)!='\n')i++;
            } else if (sql.startsWith("/*",i)) {
                comment=true;int end=sql.indexOf("*/",i+2);if(end<0){valid=false;i=sql.length();}else i=end+2;
            } else if (c=='\'' || c=='"' || c=='`') {
                quoted=true;i++;boolean closed=false;
                while(i<sql.length()) {
                    if(sql.charAt(i)=='\\' && c!='`'){i=Math.min(sql.length(),i+2);continue;}
                    if(sql.charAt(i)==c){if(i+1<sql.length() && sql.charAt(i+1)==c){i+=2;continue;}i++;closed=true;break;}i++;
                }
                valid &= closed;
            } else if (dollarQuotes && c=='$' && (i==0 || !Character.isLetterOrDigit(sql.charAt(i-1)) && sql.charAt(i-1)!='_' && sql.charAt(i-1)!='$' && sql.charAt(i-1)!='@')) {
                var delimiter=DOLLAR.matcher(sql).region(i,sql.length());
                if(delimiter.lookingAt()) {
                    quoted=true;String tag=delimiter.group();int end=sql.indexOf(tag,i+tag.length());
                    if(end<0){valid=false;i=sql.length();}else i=end+tag.length();
                } else i++;
            } else i++;
            String token=sql.substring(start,i);
            masked.append(comment?" ".repeat(token.length()):quoted?"?".repeat(token.length()):token);
            uncommented.append(comment?" ":token);
        }
        return new Scan(masked.toString(),uncommented.toString(),valid);
    }
    static String maskQuotedSql(String sql) { return maskQuotedSql(sql,DatabaseType.POSTGRESQL); }
    static String maskQuotedSql(String sql, DatabaseType type) { return scan(sql,type==DatabaseType.POSTGRESQL).masked(); }
    public static Result validate(String input, int maxLength) {
        return validate(input,maxLength,DatabaseType.HIVE);
    }
    public static Result validate(String input, int maxLength, DatabaseType type) {
        if(input==null)return Result.invalid("Query harus berupa teks.");
        if(input.length()>maxLength)return Result.invalid("Query terlalu panjang.");
        if(input.indexOf('\0')>=0)return Result.invalid("Query mengandung karakter yang tidak valid.");
        Scan scanned=scan(input,type==DatabaseType.POSTGRESQL);
        if(!scanned.valid())return Result.invalid("Kutipan atau komentar SQL belum ditutup.");
        String code=scanned.masked().replaceFirst(";\\s*$", "").trim();
        if(code.isEmpty())return Result.invalid("Query tidak boleh kosong.");
        if(code.contains(";")||CLIENT_COMMAND.matcher(code).find())return Result.invalid("Jalankan satu perintah SQL dalam satu query.");
        if(!SQL_START.matcher(code).find())return Result.invalid("Perintah SQL tidak didukung. Gunakan query data atau perintah CREATE, INSERT, UPDATE, DELETE, MERGE, ALTER, DROP, atau TRUNCATE.");
        return Result.valid(scanned.uncommented().replaceFirst(";\\s*$", "").trim());
    }
    public record Result(boolean ok,String sql,String error) {
        static Result valid(String sql){return new Result(true,sql,null);}
        static Result invalid(String error){return new Result(false,null,error);}
    }
}
