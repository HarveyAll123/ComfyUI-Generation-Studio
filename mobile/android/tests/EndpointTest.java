package studio.generation.remote;

import java.io.*;

public class EndpointTest {
    public static void main(String[] args) throws Exception {
        Endpoint ep=new Endpoint("https://192.168.1.22:8643/#12345678");
        assert ep.host.equals("192.168.1.22") && ep.code.equals("12345678");
        assert ep.path(ep.origin+"/#12345678").equals("/");
        for(String s:new String[]{"10.0.0.1","172.16.2.3","172.31.0.1","100.64.0.2","100.127.0.3"})
            assert new Endpoint(s).origin.equals("https://"+s+":8643");
        for(String s:new String[]{"172.32.0.1","192.168.01.2","100.128.0.1","127.0.0.1","192.168.1.256",
            "https://10.0.0.1@outside","http://10.0.0.1","10.0.0.1:9000","10.0.0.1/path","10.0.0.1#23"}){
            try{new Endpoint(s);throw new AssertionError(s);}catch(IllegalArgumentException expected){}
        }
        String base=ep.origin+"/result/abcdef1234567890abcdef12";
        assert !ep.download(base);
        assert ep.download(base+"?small=1") && ep.download(base+"?download=1");
        assert !ep.download(base+"?small=1&other=1");
        assert ep.path(ep.origin+"/other").isEmpty() && ep.path("https://10.0.0.1:8643/").isEmpty();
        assert ep.path(ep.origin+"/remote.mjs").equals("/remote.mjs");
        try{Endpoint.read(new ByteArrayInputStream(new byte[3]),2);throw new AssertionError();}
        catch(IOException expected){}
        System.out.println("Address, route, download and stream tests passed.");
    }
}
