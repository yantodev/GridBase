package com.peentar.thriftquery;

import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.util.*;

/** Real owner authentication, routing, SQLite and audit; no remote database. */
public final class SavedConsoleHttpTest {
    private static final HttpClient CLIENT = HttpClient.newHttpClient();
    public static void main(String[] args) throws Exception {
        Path root=Files.createTempDirectory("saved-console-http-");
        var config=AppConfig.load(root,Map.of("GITHUB_CLIENT_ID","fixture","GITHUB_CLIENT_SECRET","synthetic"));
        var workspaces=new ConnectionWorkspaces(config, p -> new JdbcService(config,p,()->{throw new AssertionError("No JDBC");}));
        var server=server(config,workspaces);
        try {
            server.start(0);String base="http://127.0.0.1:"+server.port();String a=login(base,"alice"),b=login(base,"bob");
            request(base,"/api/saved-consoles","","GET",null,401);
            check(request(base,"/api/saved-consoles",a,"GET",null,200).equals("{\"consoles\":[]}"),"Empty list");
            String body="{\"name\":\"Report\",\"sql\":\"SELECT 'private-fixture'\\n\",\"connectionId\":null,\"expectedRevision\":0}";
            request(base,"/api/saved-consoles/report",a,"PUT",body,200);
            check(!request(base,"/api/saved-consoles",a,"GET",null,200).contains("private-fixture"),"List omits SQL");
            check(request(base,"/api/saved-consoles/report",a,"GET",null,200).contains("private-fixture"),"Detail contains exact SQL");
            request(base,"/api/saved-consoles/report",b,"GET",null,404);
            request(base,"/api/saved-consoles/report",b,"PUT",body.replace("Revision\":0","Revision\":1"),404);
            request(base,"/api/saved-consoles/report",b,"DELETE","{\"expectedRevision\":1}",404);
            request(base,"/api/saved-consoles/report",a,"PUT",body,412);
            request(base,"/api/saved-consoles/report",a,"DELETE","{\"expectedRevision\":2}",412);
            for(String invalid:List.of("{}",body.replace("Revision\":0","Revision\":1.5"),body.replace("Revision\":0","Revision\":\"1\""),body.replace("Revision\":0","Revision\":9007199254740992"),body.replace("\"sql\":","\"sql\":0,\"extra\":"),body.replace("\"name\":\"Report\"","\"name\":\"Report\",\"name\":\"Other\""),body.replace("null","true"),body.replace("SELECT 'private-fixture'\\n","\\ud800"))) request(base,"/api/saved-consoles/report",a,"PUT",invalid,400);
            request(base,"/api/saved-consoles/report/extra",a,"GET",null,404);
            request(base,"/api/saved-consoles",a,"PUT",body,405);
            request(base,"/api/saved-consoles/report",a,"POST",body,405);
            var stale=CLIENT.send(HttpRequest.newBuilder(URI.create(base+"/api/saved-consoles")).header("Cookie",a).header("X-GridBase-Account","2002").GET().build(),HttpResponse.BodyHandlers.ofString());check(stale.statusCode()==409,"Account boundary");
            var hostile=CLIENT.send(HttpRequest.newBuilder(URI.create(base+"/api/saved-consoles/report")).header("Cookie",a).header("Origin","https://evil.example").header("Content-Type","application/json").PUT(HttpRequest.BodyPublishers.ofString(body)).build(),HttpResponse.BodyHandlers.ofString());check(hostile.statusCode()==403,"Origin boundary");
            for(String action:List.of("console.list","console.read","console.save","console.delete")){String events=new AuditStore(config.dataDir).list("1001",false,Map.of("action",action)).toJson();check(events.contains(action)&&!events.contains("private-fixture"),"Management audited without SQL: "+action);}
            server.stop();server=server(config,new ConnectionWorkspaces(config));server.start(0);base="http://127.0.0.1:"+server.port();a=login(base,"alice");
            check(request(base,"/api/saved-consoles/report",a,"GET",null,200).contains("private-fixture"),"Restart persistence");
            Path audit=config.dataDir.resolve("audit.sqlite"),backup=config.dataDir.resolve("audit-backup.sqlite");Files.move(audit,backup);Files.createDirectory(audit);
            try{request(base,"/api/saved-consoles/blocked",a,"PUT",body,503);}finally{Files.delete(audit);Files.move(backup,audit);}
            request(base,"/api/saved-consoles/blocked",a,"GET",null,404);
            request(base,"/api/saved-consoles/report",a,"DELETE","{\"expectedRevision\":1}",200);
            request(base,"/api/saved-consoles/report",a,"GET",null,404);
            System.out.println("Saved console HTTP tests passed");
        }finally{server.stop();try(var paths=Files.walk(root)){for(var p:paths.sorted(Comparator.reverseOrder()).toList())Files.deleteIfExists(p);}}
    }
    private static ThriftQueryServer server(AppConfig config,ConnectionWorkspaces workspaces){return new ThriftQueryServer(config,workspaces,new GitHubAuth(config.auth,(code,verifier)->new GitHubAuth.User(code.equals("bob")?"2002":"1001",code)));}
    private static String login(String base,String name)throws Exception{var flow=GitHubAuthTest.begin(base);var res=CLIENT.send(HttpRequest.newBuilder(URI.create(base+"/auth/github/callback?state="+flow.state()+"&code="+name)).header("Cookie",flow.cookie()).GET().build(),HttpResponse.BodyHandlers.ofString());check(res.statusCode()==303,"Login");return res.headers().allValues("Set-Cookie").stream().filter(v->v.startsWith("gridbase_session=")).findFirst().orElseThrow().split(";",2)[0];}
    private static String request(String base,String path,String cookie,String method,String body,int status)throws Exception{var req=HttpRequest.newBuilder(URI.create(base+path)).timeout(java.time.Duration.ofSeconds(10));if(!cookie.isEmpty())req.header("Cookie",cookie);if(body!=null)req.header("Content-Type","application/json");var res=CLIENT.send(req.method(method,body==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(body)).build(),HttpResponse.BodyHandlers.ofString());check(res.statusCode()==status,method+" "+path+" expected "+status+" got "+res.statusCode());return res.body();}
    private static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
}
