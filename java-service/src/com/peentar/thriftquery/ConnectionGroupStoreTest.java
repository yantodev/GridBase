package com.peentar.thriftquery;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.util.Comparator;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

/** Disposable SQLite fixtures only; organization must never touch remote databases. */
public final class ConnectionGroupStoreTest {
    public static void main(String[] args) throws Exception {
        Path root = Files.createTempDirectory("gridbase-groups-");
        try {
            ConnectionStore alice = new ConnectionStore(root.resolve("data"), "1001");
            ConnectionSettings settings = ConnectionSettings.fromJson("{\"type\":\"postgresql\",\"name\":\"Fixture\",\"host\":\"fixture.invalid\",\"database\":\"app\",\"username\":\"fixture\",\"password\":\"synthetic-password\"}");
            alice.save("alice", settings);
            try (var db = DriverManager.getConnection("jdbc:sqlite:" + root.resolve("data/gridbase.sqlite"));
                 var sql = db.createStatement(); var rows = sql.executeQuery("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='connection_groups'")) {
                check(rows.next() && rows.getInt(1) == 1, "Organization schema must exist without replacing saved profiles");
            }
            exercise(alice, root, settings);
            System.out.println("Connection group store tests passed");
        } finally {
            try (var paths = Files.walk(root)) { for (Path p : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(p); }
        }
    }

    private static void exercise(ConnectionStore alice, Path root, ConnectionSettings settings) throws Exception {
        check(alice.groups().groups().isEmpty(), "Existing connections begin ungrouped");
        ConnectionGroup dev = alice.createGroup("  Dev  ");
        String devId = dev.id();
        check(dev.name().equals("Dev"), "Trim name");
        alice.assignGroup("alice", devId);
        ConnectionStore reopened = new ConnectionStore(root.resolve("data"), "1001");
        check(reopened.groups().memberships().get("alice").equals(devId), "Membership survives reopen");
        check(reopened.load().get("alice").equals(settings), "Grouping does not rewrite credentials/settings");
        invalid(() -> alice.createGroup("dev"));
        for (String name : new String[]{"", " ", "x".repeat(81), "bad\nname", "bad\u007fname"}) invalid(() -> alice.createGroup(name));
        ConnectionGroup prod = alice.createGroup("Prod's 空間");
        String prodId = prod.id();
        invalid(() -> alice.renameGroup(prodId, "DEV"));
        check(alice.renameGroup(devId, "Development").name().equals("Development"), "Rename persisted");
        ConnectionStore bob = new ConnectionStore(root.resolve("data"), "2002");
        bob.save("bob", settings); bob.createGroup("Development");
        check(bob.groups().memberships().isEmpty(), "Memberships owner isolated");
        missing(() -> bob.renameGroup(devId, "Stolen")); missing(() -> bob.deleteGroup(devId));
        missing(() -> bob.assignGroup("alice", null)); missing(() -> alice.assignGroup("bob", devId));
        missing(() -> alice.assignGroup("alice", "missing"));
        alice.assignGroup("alice", null);
        check(alice.groups().memberships().isEmpty(), "Ungroup removes membership");
        alice.assignGroup("alice", devId); alice.deleteGroup(devId);
        check(alice.load().containsKey("alice"), "Deleting folder never deletes connection");
        check(alice.groups().memberships().isEmpty(), "Deleting group cleans memberships");
        alice.assignGroup("alice", prodId); alice.delete("alice");
        check(alice.groups().memberships().isEmpty(), "Connection deletion cleans membership");
        try (var db = DriverManager.getConnection("jdbc:sqlite:" + root.resolve("data/gridbase.sqlite")); var sql = db.createStatement(); var rows = sql.executeQuery("SELECT count(*) FROM connection_group_memberships")) {
            check(rows.next() && rows.getInt(1) == 0, "No orphaned membership hidden by snapshot joins");
        }
        for (int i = 1; i < 50; i++) alice.createGroup("Group " + i);
        invalid(() -> alice.createGroup("Overflow"));
        check(alice.groups().groups().size() == 50, "Bounded groups");
        race(root);
    }

    private static void race(Path root) throws Exception {
        ConnectionStore first = new ConnectionStore(root.resolve("data"), "3003"), second = new ConnectionStore(root.resolve("data"), "3003");
        CountDownLatch go = new CountDownLatch(1); AtomicInteger success = new AtomicInteger(), duplicate = new AtomicInteger();
        java.util.concurrent.atomic.AtomicReference<Throwable> failure = new java.util.concurrent.atomic.AtomicReference<>();
        Thread[] threads = new Thread[2];
        for (int i = 0; i < 2; i++) {
            final int index = i;
            threads[i] = new Thread(() -> {
                try { go.await(); (index == 0 ? first : second).createGroup(index == 0 ? "Concurrent" : "CONCURRENT"); success.incrementAndGet(); }
                catch (IllegalArgumentException expected) { duplicate.incrementAndGet(); }
                catch (Throwable error) { failure.set(error); }
            }); threads[i].start();
        }
        go.countDown(); for (Thread t : threads) { t.join(10000); check(!t.isAlive(), "Competing write terminates"); }
        check(failure.get() == null && success.get() == 1 && duplicate.get() == 1, "Competing stores enforce uniqueness: " + failure.get());
    }
    private static void invalid(Runnable work) { try { work.run(); throw new AssertionError("Invalid group accepted"); } catch (IllegalArgumentException expected) { } }
    private static void missing(Runnable work) { try { work.run(); throw new AssertionError("Foreign or missing target accepted"); } catch (ConnectionRegistry.UnknownConnectionException expected) { } }
    private static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }
}
