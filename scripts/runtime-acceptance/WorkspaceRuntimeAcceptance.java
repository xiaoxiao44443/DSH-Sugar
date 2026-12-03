package app.dsh.sugar.runtimeacceptance.tests;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.os.Bundle;
import android.os.Process;
import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** QA-only. Targets the normal Sugar APK; never registers/removes a workspace or prints credentials. */
public final class WorkspaceRuntimeAcceptance extends Instrumentation {
    private Bundle args;
    private Object client;
    private Class<?> api;
    private String execution;
    private String phase="initializing";
    private String fixturePhase="awaiting-guest-output";
    private int fixtureProgressCount;
    private Object foregroundCompanion,foregroundListener;
    private Class<?> foregroundListenerType;
    private final AtomicBoolean foregroundReady=new AtomicBoolean();
    private final AtomicBoolean foregroundFailed=new AtomicBoolean();
    @Override public void onCreate(Bundle input) { super.onCreate(input); args=input==null?new Bundle():new Bundle(input); start(); }
    @Override public void onStart() { new Thread(this::runCheck,"sugar-workspace-acceptance").start(); }
    private static void require(boolean value,String text) { if(!value)throw new IllegalStateException(text); }
    private void mark(String value) { phase=value;Bundle update=new Bundle();update.putString("phase",value);sendStatus(1,update); }
    private static Object field(Object owner,Class<?> type,String name)throws Exception {
        Field f=type.getDeclaredField(name);f.setAccessible(true);return f.get(owner);
    }
    private Object call(String name,Class<?>[] types,Object... values)throws Exception {
        try{return api.getMethod(name,types).invoke(client,values);}
        catch(InvocationTargetException e){if(e.getCause() instanceof Exception)throw (Exception)e.getCause();throw e;}
    }
    private static byte[] bytes(InputStream input)throws Exception {
        try(InputStream in=input;ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] b=new byte[8192];for(int n;(n=in.read(b))!=-1;)out.write(b,0,n);return out.toByteArray();
        }
    }
    private void progressFrom(JSONObject record)throws Exception {
        int observed=0;
        String[] lines=record.optString("stdout","").split("\n");
        for(String line:lines){
            JSONObject item;
            try{item=new JSONObject(line);}catch(Exception ignored){continue;}
            if(!"sugar-acceptance-progress".equals(item.optString("kind")))continue;
            observed++;
            if(observed<=fixtureProgressCount)continue;
            String label=item.optString("phase","");
            require(label.matches("[a-z][a-z-]{0,63}"),"Invalid fixture progress label");
            fixturePhase=label;fixtureProgressCount=observed;
            Bundle update=new Bundle();update.putString("fixture_phase",label);
            update.putInt("workspace_index",item.optInt("workspaceIndex",-1));
            update.putLong("fixture_elapsed_ms",item.optLong("elapsedMs",-1));
            for(String name:Arrays.asList("errorType","errorCode")){
                String value=item.optString(name,"");if(value.matches("[A-Za-z0-9_]{1,64}"))update.putString(name,value);
            }
            for(String name:Arrays.asList("exitCode","stdoutBytes","stderrBytes","childProcessHandles","pipeHandles","timeoutHandles"))
                if(item.has(name)&&!item.isNull(name))update.putLong(name,item.getLong(name));
            String signal=item.optString("signal","");if(signal.matches("SIG[A-Z0-9]{1,16}"))update.putString("signal",signal);
            sendStatus(1,update);
        }
    }
    /** Use the normal foreground service without restoring a user WebView or its file requests. */
    private void startBackend(Context app,Bundle output)throws Exception {
        ClassLoader loader=app.getClassLoader();
        Class<?> service=loader.loadClass("app.dsh.sugar.runtime.RuntimeForegroundService");
        foregroundListenerType=loader.loadClass("app.dsh.sugar.runtime.RuntimeForegroundService$Listener");
        foregroundCompanion=service.getField("Companion").get(null);
        foregroundListener=Proxy.newProxyInstance(loader,new Class<?>[]{foregroundListenerType},(proxy,method,values)->{
            if(method.getDeclaringClass()==Object.class){
                if("hashCode".equals(method.getName()))return System.identityHashCode(proxy);
                if("equals".equals(method.getName()))return values!=null&&values.length==1&&proxy==values[0];
                if("toString".equals(method.getName()))return "SugarAcceptanceForegroundListener";
            }
            if("onReady".equals(method.getName()))foregroundReady.set(true);
            if("onFailed".equals(method.getName()))foregroundFailed.set(true);
            // Do not retain or print callback text or the authenticated local address.
            return null;
        });
        Method start=foregroundCompanion.getClass().getMethod("start",Context.class,foregroundListenerType);
        runOnMainSync(()->{
            try{start.invoke(foregroundCompanion,app,foregroundListener);}
            catch(Exception error){foregroundFailed.set(true);}
        });
        require(!foregroundFailed.get(),"Normal Sugar foreground service could not start");
        output.putString("backend_entry","foreground-service-without-webview");
    }
    private void detachBackendListener()throws Exception {
        if(foregroundCompanion==null||foregroundListener==null)return;
        Method detach=foregroundCompanion.getClass().getMethod("detach",foregroundListenerType);
        AtomicBoolean failed=new AtomicBoolean();
        runOnMainSync(()->{
            try{detach.invoke(foregroundCompanion,foregroundListener);}
            catch(Exception error){failed.set(true);}
        });
        require(!failed.get(),"Acceptance foreground listener did not detach");
        foregroundListener=null;foregroundCompanion=null;
        // Detach only our callback. The real service and resident backend remain running.
    }
    private JSONObject awaitFixture(Bundle output)throws Exception {
        long began=SystemClock.elapsedRealtime(),lastProgress=began,lastStatus=began;
        for(;;){
            JSONObject record=(JSONObject)call("getExecution",new Class<?>[]{String.class},execution);
            int previous=fixtureProgressCount;progressFrom(record);
            long now=SystemClock.elapsedRealtime();if(fixtureProgressCount!=previous)lastProgress=now;
            JSONObject runtime=record.optJSONObject("runtime");
            String runtimePhase=runtime==null?"completed":runtime.optString("phase","");
            output.putString("fixture_last_progress",fixturePhase);
            output.putInt("fixture_progress_count",fixtureProgressCount);
            output.putInt("fixture_stdout_chars",record.optString("stdout","").length());
            output.putInt("fixture_stderr_chars",record.optString("stderr","").length());
            output.putString("fixture_state",record.optString("state",""));
            output.putInt("fixture_exit_code",record.optInt("exit_code",Integer.MIN_VALUE));
            if(!"running".equals(record.optString("state")))return record;
            if(now-lastStatus>=10000){
                Bundle update=new Bundle();update.putString("fixture_phase",fixturePhase);
                update.putLong("no_progress_ms",now-lastProgress);
                if(runtimePhase.matches("[A-Za-z0-9_-]{1,64}"))update.putString("runtime_phase",runtimePhase);
                if(runtime!=null)update.putBoolean("stdin_feeder_completed",runtime.optBoolean("stdin_feeder_completed"));
                sendStatus(1,update);lastStatus=now;
            }
            // This execution ID was created above. Do not touch any resident/other project execution.
            if(now-lastProgress>=50000||now-began>=140000){
                output.putBoolean("fixture_stalled",true);
                call("cancel",new Class<?>[]{String.class},execution);
                JSONObject ended=(JSONObject)call("waitFor",new Class<?>[]{String.class,long.class},execution,20000L);
                progressFrom(ended);
                output.putString("fixture_last_progress",fixturePhase);
                output.putInt("fixture_exit_code",ended.optInt("exit_code",Integer.MIN_VALUE));
                throw new IllegalStateException("Owned fixture stalled at "+fixturePhase);
            }
            Thread.sleep(250);
        }
    }
    private JSONObject finalReceipt(JSONObject record)throws Exception {
        JSONObject receipt=null;
        for(String line:record.getString("stdout").split("\n")){
            if(line.trim().isEmpty())continue;
            JSONObject item=new JSONObject(line);
            String kind=item.optString("kind");
            require("sugar-acceptance-progress".equals(kind)||"sugar-workspace-runtime-acceptance".equals(kind),"Unexpected fixture stdout record");
            if("sugar-workspace-runtime-acceptance".equals(kind)){
                require(receipt==null,"Duplicate fixture receipt");receipt=item;
            }
        }
        require(receipt!=null,"Missing final fixture receipt");return receipt;
    }
    private void checkRuntime(JSONObject record)throws Exception {
        require("exited".equals(record.optString("state"))&&record.optInt("exit_code",-1)==0,"Guest fixture did not exit zero");
        JSONObject result=record.getJSONObject("result");
        for(String key:Arrays.asList("binder_death_confirmed","run_sent","output_drained","broker_cleanup_confirmed","stdin_feeder_completed"))
            require(result.getBoolean(key),"Missing cleanup barrier: "+key);
        require(!record.optBoolean("truncated")&&!result.optBoolean("stdout_truncated")&&!result.optBoolean("stderr_truncated"),"Guest output truncated");
        JSONObject worker=result.getJSONObject("worker"),nativeResult=result.getJSONObject("native");
        require("isolated_runtime".equals(worker.getString("identity")),"Worker is not isolated runtime");
        require(worker.getInt("uid")!=Process.myUid()&&worker.getInt("uid")!=0&&worker.getInt("uid")!=2000,"Wrong worker UID");
        require("linux".equals(nativeResult.getString("kind"))&&nativeResult.getBoolean("runner_waited")&&nativeResult.getInt("runner_exit_code")==0,"Linux runner not reaped successfully");
        require(nativeResult.getInt("uid")==worker.getInt("uid")&&nativeResult.getInt("runner_parent_pid")==worker.getInt("pid"),"Runner identity mismatch");
    }
    @SuppressWarnings("unchecked") private void runCheck() {
        Bundle output=new Bundle();boolean passed=false;char[] secret=null;
        long started=SystemClock.elapsedRealtime();
        try {
            mark("checking-target");
            Context app=getTargetContext();
            require("app.dsh.sugar".equals(app.getPackageName()),"Unexpected target package");
            require(Process.myUid()>=10000&&Process.myUid()!=2000,"Not running with application UID");
            String prefix=args.getString("prefix","");
            require(prefix.matches("runtime-acceptance-[a-f0-9]{16,40}"),"Invalid unique test prefix");
            String left=args.getString("workspace_a",""),right=args.getString("workspace_b","");
            require(left.matches("[a-f0-9-]{36}")&&right.matches("[a-f0-9-]{36}")&&!left.equals(right),"Two different owned workspace IDs required");
            api=app.getClassLoader().loadClass("com.sucrune.probe.RuntimeClient");
            client=api.getMethod("get",Context.class).invoke(null,app);
            mark("waiting-sugar-backend");
            startBackend(app,output);
            Class<?> runtime=app.getClassLoader().loadClass("app.dsh.sugar.runtime.SugarRuntime");
            Object bridge=null,server=null;
            long deadline=SystemClock.elapsedRealtime()+180000;
            while(SystemClock.elapsedRealtime()<deadline){
                bridge=field(null,runtime,"activeProjects");server=field(null,runtime,"server");
                require(!foregroundFailed.get(),"Normal Sugar foreground service failed during startup");
                if(foregroundReady.get()&&bridge!=null&&server!=null&&field(server,server.getClass(),"loginUrl")!=null)break;
                Thread.sleep(100);
            }
            require(foregroundReady.get()&&!foregroundFailed.get()&&bridge!=null&&server!=null&&field(server,server.getClass(),"loginUrl")!=null,"Sugar backend did not become ready");
            Class<?> bridgeType=bridge.getClass();
            ((CompletableFuture<?>)bridgeType.getMethod("getRegistryReady").invoke(bridge)).get(30,TimeUnit.SECONDS);
            Map<String,String> roots=(Map<String,String>)field(bridge,bridgeType,"roots");
            String serverId=(String)field(server,server.getClass(),"execution");
            require("running".equals(((JSONObject)call("getExecution",new Class<?>[]{String.class},serverId)).getString("state")),"Sugar resident backend not running");
            JSONArray endpoints=new JSONArray();
            mark("starting-owned-project-workers");
            Method worker=bridgeType.getDeclaredMethod("worker",String.class,String.class);worker.setAccessible(true);
            for(String id:Arrays.asList(left,right)){
                String root=roots.get(id);
                require(root!=null&&(root.equals("/workspace/"+prefix+"-a")||root.equals("/workspace/"+prefix+"-b")),"Refusing an unrelated workspace root");
                JSONObject ep=(JSONObject)worker.invoke(bridge,id,root);
                require(id.equals(ep.getString("id"))&&root.equals(ep.getString("root")),"Project endpoint identity mismatch");
                endpoints.put(ep);
            }
            JSONArray active=(JSONArray)call("listExecutions",new Class<?>[]{String.class},(Object)null);
            int running=0;for(int i=0;i<active.length();i++)if("running".equals(active.getJSONObject(i).optString("state")))running++;
            output.putInt("active_before_fixture",running);
            require(running<=3,"No fourth execution slot available; unrelated work was not cancelled");
            String controlId=(String)bridgeType.getMethod("getControlId").invoke(bridge);
            byte[] source=bytes(getContext().getAssets().open("workspace-check.cjs"));
            require(source.length>0&&source.length<=1048576,"Fixture exceeds finite stdin limit");
            String endpointConfig=new JSONObject().put("prefix",prefix).put("endpoints",endpoints).toString();
            require(endpointConfig.getBytes(java.nio.charset.StandardCharsets.UTF_8).length<4096,"Endpoint capabilities exceed secret environment value limit");
            secret=endpointConfig.toCharArray();
            List<String> env=Arrays.asList("LANG=C.UTF-8","LC_ALL=C.UTF-8","PATH=/usr/bin:/bin","HOME=/home/sugar","TMPDIR=/tmp",
                "LD_LIBRARY_PATH=/lib/aarch64-linux-gnu:/usr/lib/aarch64-linux-gnu","SUCRUNE_MEMORY_POLICY=linux-jit","SUCRUNE_NETWORK_POLICY=loopback");
            mark("running-actual-plugin-fs-and-process");
            execution=(String)call("executePath",new Class<?>[]{String.class,String.class,List.class,List.class,String.class,Long.class,byte[].class,Map.class,boolean.class},
                controlId,"/usr/bin/node",Arrays.asList("--input-type=commonjs","-"),env,"/",Long.valueOf(150000),source,Collections.singletonMap("SUGAR_ACCEPTANCE_ENDPOINTS",secret),false);
            Arrays.fill(secret,'\0');secret=null;
            JSONObject record=awaitFixture(output);
            mark("validating-guest-and-cleanup");
            checkRuntime(record);
            require(record.getString("stderr").isEmpty(),"Fixture wrote stderr (inspect bounded execution diagnostics without credentials)");
            JSONObject receipt=finalReceipt(record);
            require(receipt.getBoolean("ok")&&receipt.getBoolean("fixtureRemoved")&&receipt.getInt("workspaces")==2&&receipt.getInt("checks")==37&&"SIGKILL".equals(receipt.getString("cancelSignal")),"Invalid fixture receipt");
            require(!foregroundFailed.get(),"Normal Sugar foreground service failed during acceptance");
            require("running".equals(((JSONObject)call("getExecution",new Class<?>[]{String.class},serverId)).getString("state")),"Sugar resident backend stopped during acceptance");
            output.putString("receipt",receipt.toString());output.putInt("application_uid",Process.myUid());
            output.putString("server_execution",serverId);output.putString("fixture_execution",execution);
            output.putBoolean("resident_survived",true);output.putBoolean("owned_workspace_registry_unchanged",true);
            passed=true;
        } catch(Throwable error) {
            Throwable cause=error instanceof InvocationTargetException?error.getCause():error;
            // Reflection exceptions may contain request objects. Do not print their details/tokens.
            output.putString("failure_type",cause.getClass().getName());
            if(cause instanceof IllegalStateException)output.putString("failure",cause.getMessage());
        } finally {
            if(secret!=null)Arrays.fill(secret,'\0');
            if(execution!=null&&client!=null)try{
                JSONObject state=(JSONObject)call("getExecution",new Class<?>[]{String.class},execution);
                if("running".equals(state.getString("state"))){call("cancel",new Class<?>[]{String.class},execution);call("waitFor",new Class<?>[]{String.class,long.class},execution,20000L);}
            }catch(Throwable failure){passed=false;output.putBoolean("fixture_cleanup_failed",true);}
            try{detachBackendListener();}
            catch(Throwable failure){passed=false;output.putBoolean("foreground_listener_detach_failed",true);}
            output.putLong("elapsed_ms",SystemClock.elapsedRealtime()-started);output.putInt("passed",passed?1:0);output.putInt("failed",passed?0:1);
            output.putString("last_phase",phase);if(execution!=null)output.putString("fixture_execution",execution);
            finish(passed?Activity.RESULT_OK:Activity.RESULT_CANCELED,output);
        }
    }
}
