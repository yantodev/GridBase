package com.peentar.thriftquery;

import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.lang.reflect.Proxy;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

public final class QueryGenerationHttpTest {
    public static void main(String[] args)throws Exception {
        Path root=Files.createTempDirectory("query-generation-");var count=new AtomicInteger();
        var config=AppConfig.load(root,Map.of("GITHUB_CLIENT_ID","fixture","GITHUB_CLIENT_SECRET","synthetic"));
        var workspaces=new ConnectionWorkspaces(config,p->new JdbcService(config,p,()->(java.sql.Connection)Proxy.newProxyInstance(java.sql.Connection.class.getClassLoader(),new Class[]{java.sql.Connection.class},(o,m,a)->switch(m.getName()){
            case "isValid" -> true;
            case "setReadOnly","close" -> null;
            case "createStatement" -> Proxy.newProxyInstance(java.sql.Statement.class.getClassLoader(),new Class[]{java.sql.Statement.class},(s,n,b)->switch(n.getName()){
                case "execute" -> {count.incrementAndGet();yield false;}
                case "getUpdateCount" -> 1;
                case "setQueryTimeout","close" -> null;
                default -> throw new UnsupportedOperationException(n.getName());
            });
            default -> throw new UnsupportedOperationException(m.getName());
        })));
        var server=new ThriftQueryServer(config,workspaces,new GitHubAuth(config.auth,(code,v)->new GitHubAuth.User("1001","fixture")));
        try {
            server.start(0);String base="http://127.0.0.1:"+server.port();var client=HttpClient.newHttpClient();var flow=GitHubAuthTest.begin(base);
            var login=client.send(HttpRequest.newBuilder(URI.create(base+"/auth/github/callback?state="+flow.state()+"&code=fixture")).header("Cookie",flow.cookie()).GET().build(),HttpResponse.BodyHandlers.ofString());
            String cookie=login.headers().allValues("Set-Cookie").stream().filter(v->v.startsWith("gridbase_session=")).findFirst().orElseThrow().split(";",2)[0];
            var registry=workspaces.forOwner("1001");var first=registry.connect("pg",settings("First"));String g1=first.settings().generation();
            check(send(client,base,cookie,g1,200),"First query");check(count.get()==1,"One query");JdbcService captured=registry.require("pg");
            var next=registry.connect("pg",settings("Second"));String g2=next.settings().generation();
            send(client,base,cookie,g1,412);check(count.get()==1,"Stale request never reaches JDBC");
            send(client,base,cookie,g2,200);check(count.get()==2,"Correct generation executes");
            send(client,base,cookie,null,200);check(count.get()==3,"Legacy omission supported");
            send(client,base,cookie,"bad",400);check(count.get()==3,"Malformed rejected");
            captured.query("UPDATE fixture SET x=1");check(count.get()==4,"Captured old service still works");
            registry.disconnect("pg");send(client,base,cookie,g2,404);check(count.get()==4,"Disconnected denied");
            var mysql=registry.connect("pg",ConnectionSettings.fromJson("{\"type\":\"mysql\",\"name\":\"MySQL\",\"jdbcUrl\":\"jdbc:mysql://fixture.invalid/app?allowMultiQueries=true\",\"username\":\"fixture\",\"password\":\"synthetic\"}"));
            String multi="SELECT @$$; DELETE FROM fixture; SELECT @$$;";
            var rejected=client.send(HttpRequest.newBuilder(URI.create(base+"/api/query")).header("Cookie",cookie).header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString("{\"connectionId\":\"pg\",\"expectedGeneration\":"+JsonUtil.quote(mysql.settings().generation())+",\"sql\":"+JsonUtil.quote(multi)+"}")).build(),HttpResponse.BodyHandlers.ofString());
            check(rejected.statusCode()==422&&count.get()==4,"MySQL multi-query rejected before synthetic JDBC even when driver option enabled");
            var single=client.send(HttpRequest.newBuilder(URI.create(base+"/api/query")).header("Cookie",cookie).header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString("{\"connectionId\":\"pg\",\"sql\":\"SELECT $$ FROM fixture\"}")).build(),HttpResponse.BodyHandlers.ofString());
            check(single.statusCode()==200&&count.get()==5,"MySQL dollar identifier is not parsed as an unterminated PostgreSQL literal");
            System.out.println("Query generation HTTP tests passed");
        }finally{server.stop();try(var paths=Files.walk(root)){for(var p:paths.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(p);}}
    }
    private static boolean send(HttpClient client,String base,String cookie,String generation,int status)throws Exception {
        String body="{\"sql\":\"UPDATE fixture SET x=1\",\"connectionId\":\"pg\""+(generation==null?"":",\"expectedGeneration\":"+JsonUtil.quote(generation))+"}";
        var res=client.send(HttpRequest.newBuilder(URI.create(base+"/api/query")).header("Cookie",cookie).header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString(body)).build(),HttpResponse.BodyHandlers.ofString());check(res.statusCode()==status,"Expected "+status+" got "+res.statusCode());return true;
    }
    private static ConnectionSettings settings(String name){return ConnectionSettings.fromJson("{\"type\":\"postgresql\",\"name\":"+JsonUtil.quote(name)+",\"host\":\"fixture.invalid\",\"database\":\"app\",\"username\":\"fixture\",\"password\":\"synthetic\"}");}
    private static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
}
