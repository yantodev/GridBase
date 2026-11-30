package com.peentar.thriftquery;

import java.nio.file.*;
import java.sql.DriverManager;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

/** Real private disposable SQLite, never a remote database. */
public final class SavedConsoleStoreTest {
    private static final String SQL = "-- private fixture\nSELECT 'saved-only-marker';";
    public static void main(String[] args) throws Exception {
        Path root = Files.createTempDirectory("saved-console-store-");
        try {
            ConnectionStore alice = new ConnectionStore(root, "1001"), bob = new ConnectionStore(root, "2002");
            var profile = ConnectionSettings.fromJson("{\"type\":\"postgresql\",\"name\":\"Fixture\",\"host\":\"fixture.invalid\",\"database\":\"app\",\"username\":\"fixture\",\"password\":\"synthetic\"}");
            alice.save("pg", profile); bob.save("bob", profile);
            byte[] original = profileBytes(root);
            var first = alice.saveConsole("one", "  Report  ", SQL, "pg", 0);
            check(first.revision() == 1 && first.name().equals("Report"), "Create trims and starts revision1");
            check(!first.summaryJson().contains(SQL) && !first.toString().contains("saved-only-marker"), "Summary and diagnostic output omit SQL");
            check(new ConnectionStore(root,"1001").savedConsole("one").sql().equals(SQL), "Reopen retains exact SQL");
            check(bob.savedConsoles().isEmpty(), "Owner list isolated");
            expect(SavedConsole.NotFound.class, () -> bob.savedConsole("one"));
            expect(ConnectionRegistry.UnknownConnectionException.class, () -> bob.saveConsole("one","Foreign","SELECT 1","pg",0));
            expect(SavedConsole.NotFound.class, () -> bob.deleteSavedConsole("one",1));
            expect(SavedConsole.Conflict.class, () -> alice.saveConsole("one","Overwrite","",null,0));
            expect(SavedConsole.Conflict.class, () -> alice.deleteSavedConsole("one",9));
            var second = alice.saveConsole("one","Report v2","", "pg",1);
            check(second.revision()==2 && second.sql().isEmpty(), "Empty SQL allowed and revision increments");
            check(Arrays.equals(original,profileBytes(root)), "Document changes do not rewrite encrypted profile");
            for (String name : new String[]{"", " ", "x".repeat(81), "bad\nname"}) expect(IllegalArgumentException.class, () -> alice.saveConsole("bad",name,"",null,0));
            expect(IllegalArgumentException.class, () -> alice.saveConsole("bad","Name","x".repeat(20001),null,0));
            expect(ConnectionStore.StoreException.class, () -> {
                try (var db=DriverManager.getConnection("jdbc:sqlite:"+root.resolve("gridbase.sqlite"));var stmt=db.createStatement()) {
                    stmt.executeUpdate("UPDATE saved_consoles SET revision=99 WHERE id='one'");
                } catch (Exception e) { throw new AssertionError(e); }
                alice.savedConsole("one");
            });
            try(var db=DriverManager.getConnection("jdbc:sqlite:"+root.resolve("gridbase.sqlite"));var stmt=db.createStatement()) {stmt.executeUpdate("UPDATE saved_consoles SET revision=2 WHERE id='one'");}
            alice.delete("pg"); var detached=alice.savedConsole("one");
            check(detached.connectionId()==null && detached.revision()==3 && detached.sql().isEmpty(),"Deleting connection detaches and versions document");
            expect(SavedConsole.Conflict.class, () -> alice.saveConsole("one","Stale",SQL,null,2));
            expect(ConnectionRegistry.UnknownConnectionException.class, () -> alice.saveConsole("one","Bad binding",SQL,"pg",3));
            alice.deleteSavedConsole("one",3); expect(SavedConsole.NotFound.class, () -> alice.savedConsole("one"));
            alice.saveConsole("cipher","Cipher name",SQL,null,0);
            bob.saveConsole("transplant","Bob","SELECT 2",null,0);
            try(var db=DriverManager.getConnection("jdbc:sqlite:"+root.resolve("gridbase.sqlite"));var stmt=db.createStatement()) {stmt.executeUpdate("UPDATE saved_consoles SET payload=(SELECT payload FROM saved_consoles WHERE owner_id='1001' AND id='cipher') WHERE owner_id='2002' AND id='transplant'");}
            expect(ConnectionStore.StoreException.class,()->bob.savedConsole("transplant"));
            try(var db=DriverManager.getConnection("jdbc:sqlite:"+root.resolve("gridbase.sqlite"));var stmt=db.createStatement()) {stmt.executeUpdate("DELETE FROM saved_consoles WHERE owner_id='2002' AND id='transplant'");}
            try(var db=DriverManager.getConnection("jdbc:sqlite:"+root.resolve("gridbase.sqlite"));var stmt=db.createStatement();var rows=stmt.executeQuery("SELECT payload FROM saved_consoles WHERE id='cipher'")) {
                check(rows.next(),"Saved encrypted payload");String text=new String(rows.getBytes(1),java.nio.charset.StandardCharsets.UTF_8);
                check(!text.contains("saved-only-marker")&&!text.contains("Cipher name"),"SQL and name encrypted");
            }
            race(root);
            capacityRace(root);
            for(int i=1;i<100;i++)alice.saveConsole("item-"+i,"Item "+i,"",null,0);
            expect(IllegalArgumentException.class,()->alice.saveConsole("overflow","Overflow","",null,0));
            check(alice.savedConsoles().size()==100,"Per-account capacity");
            bob.saveConsole("cipher","Bob","SELECT 2",null,0);check(bob.savedConsole("cipher").sql().equals("SELECT 2"),"Same document ID isolated across owners");
            System.out.println("Saved console store tests passed");
        } finally {try(var paths=Files.walk(root)){for(Path p:paths.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(p);}}
    }
    private static void race(Path root)throws Exception {
        var a=new ConnectionStore(root,"3003");var b=new ConnectionStore(root,"3003");a.saveConsole("race","Start","",null,0);
        var go=new CountDownLatch(1);var won=new AtomicInteger();var conflict=new AtomicInteger();var failure=new AtomicReference<Throwable>();
        Thread[] threads=new Thread[2];for(int i=0;i<2;i++){final var store=i==0?a:b;threads[i]=new Thread(()->{try{go.await();store.saveConsole("race","Changed","SELECT 1",null,1);won.incrementAndGet();}catch(SavedConsole.Conflict expected){conflict.incrementAndGet();}catch(Throwable e){failure.set(e);}});threads[i].start();}
        go.countDown();for(var t:threads){t.join(10000);check(!t.isAlive(),"Writes terminate");}check(won.get()==1&&conflict.get()==1&&failure.get()==null,"One revision winner");
    }
    private static void capacityRace(Path root)throws Exception {
        var a=new ConnectionStore(root,"4004");var b=new ConnectionStore(root,"4004");for(int i=0;i<99;i++)a.saveConsole("doc-"+i,"Item","",null,0);
        var go=new CountDownLatch(1);var won=new AtomicInteger();var rejected=new AtomicInteger();var failure=new AtomicReference<Throwable>();
        Thread[] threads=new Thread[2];for(int i=0;i<2;i++){final var store=i==0?a:b;final int n=i;threads[i]=new Thread(()->{try{go.await();store.saveConsole("last-"+n,"Last","",null,0);won.incrementAndGet();}catch(IllegalArgumentException expected){rejected.incrementAndGet();}catch(Throwable e){failure.set(e);}});threads[i].start();}
        go.countDown();for(var t:threads){t.join(10000);check(!t.isAlive(),"Capacity race terminates");}check(won.get()==1&&rejected.get()==1&&failure.get()==null&&a.savedConsoles().size()==100,"Capacity serialized across store instances");
    }
    private static byte[] profileBytes(Path root)throws Exception {try(var db=DriverManager.getConnection("jdbc:sqlite:"+root.resolve("gridbase.sqlite"));var q=db.createStatement();var rows=q.executeQuery("SELECT settings FROM connections WHERE id='pg'")){check(rows.next(),"Profile exists");return rows.getBytes(1);}}
    private static void expect(Class<? extends Throwable> type,Runnable action){try{action.run();throw new AssertionError("Expected "+type.getSimpleName());}catch(Throwable e){if(!type.isInstance(e))throw e;}}
    private static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
}
