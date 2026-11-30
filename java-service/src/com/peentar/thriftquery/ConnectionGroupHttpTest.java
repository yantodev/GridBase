package com.peentar.thriftquery;

import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

/** Real HTTP/auth/audit and private SQLite; no external JDBC. */
public final class ConnectionGroupHttpTest {
    private static final HttpClient CLIENT = HttpClient.newBuilder().connectTimeout(java.time.Duration.ofSeconds(5)).build();
    public static void main(String[] args) throws Exception {
        Path root = Files.createTempDirectory("group-http-");
        AppConfig config = AppConfig.load(root, Map.of("GITHUB_CLIENT_ID", "fixture", "GITHUB_CLIENT_SECRET", "synthetic"));
        AtomicInteger opened = new AtomicInteger();
        var factory = (ConnectionRegistry.ServiceFactory) profile -> new JdbcService(config, profile, () -> { opened.incrementAndGet(); throw new java.sql.SQLException("No remote calls allowed"); });
        ConnectionWorkspaces workspaces = new ConnectionWorkspaces(config, factory);
        ThriftQueryServer server = server(config, workspaces);
        try {
            server.start(0); String base = "http://127.0.0.1:" + server.port();
            String alice = login(base, "alice"), bob = login(base, "bob");
            request(base, "/api/connection-groups", "", "GET", null, 401);
            check(request(base, "/api/connection-groups", alice, "GET", null, 200).equals("{\"groups\":[],\"memberships\":[]}"), "Empty owner organization");
            String profile = "{\"type\":\"postgresql\",\"name\":\"Fixture\",\"host\":\"fixture.invalid\",\"database\":\"app\",\"username\":\"fixture\",\"password\":\"synthetic-password\",\"connectionId\":\"alice\"}";
            request(base, "/api/connections", alice, "POST", profile, 200);
            String generation = workspaces.forOwner("1001").mcp("alice").generation();
            String created = request(base, "/api/connection-groups", alice, "POST", "{\"name\":\"Dev\"}", 200);
            String id = StrictJson.object(created).getAsJsonObject("group").get("id").getAsString();
            request(base, "/api/connection-groups", alice, "POST", "{\"name\":\"dev\"}", 400);
            request(base, "/api/connection-groups/" + id, alice, "PATCH", "{\"name\":\"Prod\"}", 200);
            String member = "{\"connectionId\":\"alice\",\"groupId\":" + JsonUtil.quote(id) + "}";
            request(base, "/api/connection-group-memberships", alice, "PUT", member, 200);
            check(request(base, "/api/connection-groups", alice, "GET", null, 200).contains("\"connectionId\":\"alice\""), "Membership in snapshot");
            check(!request(base, "/api/connection-groups", bob, "GET", null, 200).contains(id), "Other owner cannot see group");
            request(base, "/api/connection-groups/" + id, bob, "PATCH", "{\"name\":\"Stolen\"}", 404);
            request(base, "/api/connection-groups/" + id, bob, "DELETE", null, 404);
            request(base, "/api/connection-group-memberships", bob, "PUT", member, 404);
            request(base, "/api/connection-group-memberships", alice, "PUT", "{\"connectionId\":\"alice\",\"groupId\":\"missing\"}", 404);
            for (String body : List.of("{}", "{\"name\":null}", "{\"name\":3}", "{\"name\":\"A\",\"ownerId\":\"2002\"}", "{\"name\":\"A\",\"name\":\"B\"}", "[]")) request(base, "/api/connection-groups", alice, "POST", body, 400);
            for (String body : List.of("{}", "{\"connectionId\":\"alice\"}", "{\"connectionId\":\"alice\",\"groupId\":3}", "{\"connectionId\":\"alice\",\"groupId\":null,\"owner\":\"2002\"}")) request(base, "/api/connection-group-memberships", alice, "PUT", body, 400);
            request(base, "/api/connection-groups/x/extra", alice, "GET", null, 404);
            request(base, "/api/connection-groups", alice, "PUT", "{}", 405);
            request(base, "/api/connection-groups/" + id, alice, "POST", "{}", 405);
            var stale = CLIENT.send(HttpRequest.newBuilder(URI.create(base + "/api/connection-groups")).header("Cookie", alice).header("X-GridBase-Account", "2002").GET().build(), HttpResponse.BodyHandlers.ofString());
            check(stale.statusCode() == 409 && !stale.body().contains(id), "Stale account header denied");
            var csrf = CLIENT.send(HttpRequest.newBuilder(URI.create(base + "/api/connection-group-memberships")).header("Cookie", alice).header("Origin", "https://evil.example").header("Content-Type", "application/json").PUT(HttpRequest.BodyPublishers.ofString(member)).build(), HttpResponse.BodyHandlers.ofString());
            check(csrf.statusCode() == 403, "Membership mutation retains CSRF check");
            check(workspaces.forOwner("1001").mcp("alice").generation().equals(generation) && opened.get() == 0, "No grants invalidated or remote connection opened");
            var events = new AuditStore(config.dataDir).list("1001", false, Map.of("action", "connection.group")).toJson();
            check(events.contains("\"connectionId\":\"alice\"") && !events.contains("synthetic-password"), "Safe membership audit");
            server.stop(); workspaces = new ConnectionWorkspaces(config, factory); server = server(config, workspaces); server.start(0);
            base = "http://127.0.0.1:" + server.port(); alice = login(base, "alice");
            check(request(base, "/api/connection-groups", alice, "GET", null, 200).contains("Prod"), "Groups survive server restart");
            request(base, "/api/connection-groups/" + id, alice, "DELETE", null, 200);
            check(request(base, "/api/connection-groups", alice, "GET", null, 200).contains("\"memberships\":[]"), "Group deletion ungroups");
            check(workspaces.forOwner("1001").entries().size() == 1, "Group deletion retains connection");
            request(base, "/api/connection-group-memberships", alice, "PUT", member, 404);
            Path audit = config.dataDir.resolve("audit.sqlite"), backup = config.dataDir.resolve("audit-backup.sqlite");
            Files.move(audit, backup); Files.createDirectory(audit);
            try { request(base, "/api/connection-groups", alice, "POST", "{\"name\":\"Blocked\"}", 503); }
            finally { Files.delete(audit); Files.move(backup, audit); }
            check(workspaces.forOwner("1001").groups().groups().isEmpty(), "Audit failure prevents mutation");
            System.out.println("Connection group HTTP tests passed");
        } finally {
            server.stop(); try (var paths = Files.walk(root)) { for (Path p : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(p); }
        }
    }
    private static ThriftQueryServer server(AppConfig config, ConnectionWorkspaces workspaces) {
        return new ThriftQueryServer(config, workspaces, new GitHubAuth(config.auth, (code, verifier) -> new GitHubAuth.User(code.equals("bob") ? "2002" : "1001", code)));
    }
    private static String login(String base, String name) throws Exception {
        var flow = GitHubAuthTest.begin(base);
        var response = CLIENT.send(HttpRequest.newBuilder(URI.create(base + "/auth/github/callback?state=" + flow.state() + "&code=" + name)).header("Cookie", flow.cookie()).GET().build(), HttpResponse.BodyHandlers.ofString());
        check(response.statusCode() == 303, "Synthetic login");
        return response.headers().allValues("Set-Cookie").stream().filter(v -> v.startsWith("gridbase_session=")).findFirst().orElseThrow().split(";", 2)[0];
    }
    private static String request(String base, String path, String cookie, String method, String body, int status) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create(base + path)).timeout(java.time.Duration.ofSeconds(10));
        if (!cookie.isEmpty()) builder.header("Cookie", cookie);
        if (body != null) builder.header("Content-Type", "application/json");
        var response = CLIENT.send(builder.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
        check(response.statusCode() == status, method + " " + path + " expected " + status + " got " + response.statusCode() + ": " + response.body());
        return response.body();
    }
    private static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
}
