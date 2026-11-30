package com.peentar.thriftquery;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

public final class ConnectionGroupRegistryTest {
    public static void main(String[] args) throws Exception {
        Path root = Files.createTempDirectory("gridbase-group-registry-");
        try {
            AppConfig config = AppConfig.load(root, Map.of());
            AtomicInteger tested = new AtomicInteger();
            ConnectionRegistry.ServiceFactory factory = profile -> new JdbcService(config, profile, () -> {
                tested.incrementAndGet();
                return (java.sql.Connection) java.lang.reflect.Proxy.newProxyInstance(java.sql.Connection.class.getClassLoader(), new Class[]{java.sql.Connection.class}, (p, m, a) -> switch (m.getName()) {
                    case "isValid" -> true;
                    case "setReadOnly", "close" -> null;
                    default -> throw new UnsupportedOperationException(m.getName());
                });
            });
            ConnectionRegistry registry = new ConnectionRegistry(factory, new ConnectionStore(config.dataDir, "1001"));
            var settings = ConnectionSettings.fromJson("{\"type\":\"postgresql\",\"name\":\"Fixture\",\"host\":\"fixture.invalid\",\"database\":\"app\",\"username\":\"fixture\",\"password\":\"synthetic-password\",\"mcpReadOnly\":true}");
            var entry = registry.connect("fixture", settings);
            String generation = registry.mcp("fixture").generation();
            var group = registry.createGroup("Dev");
            registry.assignGroup("fixture", group.id());
            registry.renameGroup(group.id(), "Prod");
            check(registry.entries().get(0) == entry && registry.require("fixture") == entry.service(), "Group changes preserve active Entry and captured service");
            check(registry.defaultId().equals("fixture") && registry.mcp("fixture").generation().equals(generation), "Default and MCP grant generation unchanged");
            check(registry.mcp("fixture").readOnly() && tested.get() == 1, "No reconnection or read-only policy change");
            registry.deleteGroup(group.id());
            check(registry.entries().get(0) == entry && registry.details("fixture").equals(entry.settings()), "Group delete preserves live settings");
            System.out.println("Connection group registry tests passed");
        } finally {
            try (var paths = Files.walk(root)) { for (Path p : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(p); }
        }
    }
    private static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
}
