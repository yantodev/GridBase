package com.peentar.thriftquery;

import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.util.Set;
import java.util.stream.Collectors;

/** Owned application documents only; no MCP or JDBC calls. */
final class SavedConsoleApi {
    void handle(HttpExchange exchange, ConnectionRegistry connections) throws IOException {
        String path = exchange.getRequestURI().getPath(), method = exchange.getRequestMethod();
        try {
            if (path.equals("/api/saved-consoles")) {
                if (!method.equals("GET")) { send(exchange,405,"Method tidak didukung."); return; }
                ThriftQueryServer.sendJson(exchange,200,"{\"consoles\":["+connections.savedConsoles().stream().map(SavedConsole::summaryJson).collect(Collectors.joining(","))+"]}");
            } else if (path.matches("/api/saved-consoles/[a-zA-Z0-9_-]{1,100}")) {
                String id = path.substring("/api/saved-consoles/".length());
                switch (method) {
                    case "GET" -> ThriftQueryServer.sendJson(exchange,200,connections.savedConsole(id).toJson());
                    case "PUT" -> {
                        var body = body(exchange,Set.of("name","sql","connectionId","expectedRevision"));
                        String name = text(body,"name"), sql = text(body,"sql");
                        String target = body.get("connectionId").isJsonNull() ? null : SavedConsole.validId(text(body,"connectionId"));
                        var saved = connections.saveConsole(id,name,sql,target,revision(body));
                        ThriftQueryServer.sendJson(exchange,200,"{\"ok\":true,\"console\":"+saved.toJson()+"}");
                    }
                    case "DELETE" -> {
                        connections.deleteSavedConsole(id,revision(body(exchange,Set.of("expectedRevision"))));
                        ThriftQueryServer.sendJson(exchange,200,"{\"ok\":true}");
                    }
                    default -> send(exchange,405,"Method tidak didukung.");
                }
            } else send(exchange,404,"Endpoint tidak ditemukan.");
        } catch (SavedConsole.NotFound | ConnectionRegistry.UnknownConnectionException missing) { send(exchange,404,"Console atau koneksi tidak ditemukan."); }
        catch (SavedConsole.Conflict conflict) { send(exchange,412,conflict.getMessage()); }
    }
    private static com.google.gson.JsonObject body(HttpExchange exchange, Set<String> fields) throws IOException {
        String type=exchange.getRequestHeaders().getFirst("Content-Type");
        if(type==null || !type.split(";",2)[0].trim().equalsIgnoreCase("application/json"))throw new IllegalArgumentException();
        var value=StrictJson.object(ThriftQueryServer.readBody(exchange));
        if(!value.keySet().equals(fields))throw new IllegalArgumentException();
        return value;
    }
    private static String text(com.google.gson.JsonObject body,String field) {
        var value=body.get(field);
        if(value==null||!value.isJsonPrimitive()||!value.getAsJsonPrimitive().isString())throw new IllegalArgumentException();
        return value.getAsString();
    }
    private static long revision(com.google.gson.JsonObject body) {
        var value=body.get("expectedRevision");
        if(value==null||!value.isJsonPrimitive()||!value.getAsJsonPrimitive().isNumber())throw new IllegalArgumentException();
        try { long revision=value.getAsBigDecimal().longValueExact(); if(revision<0||revision>SavedConsole.MAX_REVISION)throw new IllegalArgumentException();return revision; }
        catch(ArithmeticException invalid){throw new IllegalArgumentException();}
    }
    private static void send(HttpExchange exchange,int status,String message)throws IOException {ThriftQueryServer.sendJson(exchange,status,"{\"error\":"+JsonUtil.quote(message)+"}");}
}
