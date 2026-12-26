package in.railquick.app;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.CancellationSignal;
import android.speech.RecognizerIntent;
import androidx.activity.result.ActivityResult;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import com.getcapacitor.annotation.ActivityCallback;
import androidx.core.content.ContextCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.auth.api.signin.GoogleSignInStatusCodes;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.tasks.Task;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "RailQuickAuth")
public class RailQuickAuthPlugin extends Plugin {

    private final ExecutorService httpPool = Executors.newCachedThreadPool();

    private static String sha256Hex(String raw) {
        if (raw == null || raw.isEmpty()) return null;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception ignored) {
            return null;
        }
    }

    private String pendingClientId = "";
    private String pendingHashedNonce = null;

    @PluginMethod
    public void getGoogleIdToken(PluginCall call) {
        String clientId = call.getString("clientId", "");
        String rawNonce = call.getString("nonce", "");
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed() || clientId.isEmpty()) {
            JSObject res = new JSObject();
            res.put("success", false);
            res.put("fallbackRequired", true);
            res.put("reason", "Missing activity or client ID");
            call.resolve(res);
            return;
        }

        this.pendingClientId = clientId;
        this.pendingHashedNonce = sha256Hex(rawNonce);

        // Primary: native GoogleSignIn account chooser directly in-app (avoids CredentialManager HiddenActivity cancel bugs)
        tryNativeGoogleSignInPicker(activity, clientId, call);
    }

    private void tryNativeGoogleSignInPicker(Activity activity, String clientId, PluginCall call) {
        try {
            GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
                    .requestIdToken(clientId)
                    .requestEmail()
                    .build();
            GoogleSignInClient signInClient = GoogleSignIn.getClient(activity, gso);
            // Clear stale local selection so the user gets a clean in-app Google Account Chooser sheet
            signInClient.signOut().addOnCompleteListener(activity, signOutTask -> {
                try {
                    Intent signInIntent = signInClient.getSignInIntent();
                    startActivityForResult(call, signInIntent, "onGoogleSignInActivityResult");
                } catch (Exception e) {
                    trySignInWithGoogleOption(
                            activity,
                            pendingClientId,
                            pendingHashedNonce,
                            e.getMessage() != null ? e.getMessage() : "GoogleSignIn launch failed",
                            call
                    );
                }
            });
        } catch (Exception e) {
            trySignInWithGoogleOption(
                    activity,
                    clientId,
                    pendingHashedNonce,
                    e.getMessage() != null ? e.getMessage() : "GoogleSignIn init failed",
                    call
            );
        }
    }

    @ActivityCallback
    private void onGoogleSignInActivityResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Activity activity = getActivity();
        Intent data = result.getData();

        try {
            Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(data);
            GoogleSignInAccount account = task.getResult(ApiException.class);
            String idToken = account != null ? account.getIdToken() : null;
            if (idToken != null && !idToken.isEmpty()) {
                JSObject out = new JSObject();
                out.put("success", true);
                out.put("idToken", idToken);
                out.put("hasNonce", false);
                call.resolve(out);
                return;
            }
            if (activity != null && !pendingClientId.isEmpty()) {
                trySignInWithGoogleOption(activity, pendingClientId, pendingHashedNonce, "Empty ID token from GoogleSignIn", call);
                return;
            }
            JSObject err = new JSObject();
            err.put("success", false);
            err.put("fallbackRequired", true);
            err.put("reason", "Google account selected without an ID token.");
            call.resolve(err);
        } catch (ApiException apiEx) {
            int code = apiEx.getStatusCode();
            String codeName = GoogleSignInStatusCodes.getStatusCodeString(code);
            if (code == GoogleSignInStatusCodes.SIGN_IN_CANCELLED) {
                JSObject out = new JSObject();
                out.put("success", false);
                out.put("cancelled", true);
                out.put("statusCode", code);
                out.put("reason", "Google sign-in cancelled.");
                call.resolve(out);
                return;
            }
            // Non-cancel failure (e.g., 10 DEVELOPER_ERROR, 12500 SIGN_IN_FAILED, etc.): try CredentialManager once before returning detail
            String reason = "Google Play Services error " + code + " (" + codeName + ")";
            if (activity != null && !pendingClientId.isEmpty()) {
                trySignInWithGoogleOption(activity, pendingClientId, pendingHashedNonce, reason, call);
                return;
            }
            JSObject out = new JSObject();
            out.put("success", false);
            out.put("statusCode", code);
            out.put("fallbackRequired", code != 10 && code != 12500);
            out.put("reason", reason);
            call.resolve(out);
        } catch (Exception e) {
            String reason = e.getMessage() != null ? e.getMessage() : "Google sign-in error";
            if (activity != null && !pendingClientId.isEmpty()) {
                trySignInWithGoogleOption(activity, pendingClientId, pendingHashedNonce, reason, call);
                return;
            }
            JSObject out = new JSObject();
            out.put("success", false);
            out.put("fallbackRequired", true);
            out.put("reason", reason);
            call.resolve(out);
        }
    }

    private void trySignInWithGoogleOption(
            Activity activity,
            String clientId,
            String hashedNonce,
            String previousReason,
            PluginCall call) {
        try {
            CredentialManager credentialManager = CredentialManager.create(activity);
            GetSignInWithGoogleOption.Builder btnBuilder = new GetSignInWithGoogleOption.Builder(clientId);
            if (hashedNonce != null) {
                btnBuilder.setNonce(hashedNonce);
            }
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                    .addCredentialOption(btnBuilder.build())
                    .build();

            credentialManager.getCredentialAsync(
                    activity,
                    request,
                    null,
                    ContextCompat.getMainExecutor(activity),
                    new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override
                        public void onResult(GetCredentialResponse result) {
                            if (resolveGoogleIdTokenResult(result, call)) {
                                return;
                            }
                            tryGetGoogleIdOption(activity, clientId, hashedNonce, previousReason, call);
                        }

                        @Override
                        public void onError(GetCredentialException e) {
                            String primaryErr = e.getMessage() != null ? e.getMessage() : e.getType();
                            if (e instanceof GetCredentialCancellationException
                                    && primaryErr.toLowerCase().contains("cancelled by the user")) {
                                JSObject out = new JSObject();
                                out.put("success", false);
                                out.put("cancelled", true);
                                out.put("errorType", e.getType());
                                out.put("reason", previousReason != null && !previousReason.isEmpty()
                                        ? previousReason + " | " + primaryErr
                                        : "Google sign-in cancelled.");
                                call.resolve(out);
                                return;
                            }
                            String combined = previousReason != null && !previousReason.isEmpty()
                                    ? previousReason + " | " + primaryErr
                                    : primaryErr;
                            tryGetGoogleIdOption(activity, clientId, hashedNonce, combined, call);
                        }
                    }
            );
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : "SignInWithGoogle unavailable";
            String combined = previousReason != null && !previousReason.isEmpty()
                    ? previousReason + " | " + msg
                    : msg;
            tryGetGoogleIdOption(activity, clientId, hashedNonce, combined, call);
        }
    }

    private void tryGetGoogleIdOption(
            Activity activity,
            String clientId,
            String hashedNonce,
            String previousReason,
            PluginCall call) {
        try {
            CredentialManager credentialManager = CredentialManager.create(activity);
            GetGoogleIdOption.Builder optBuilder = new GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(clientId)
                    .setAutoSelectEnabled(false);

            if (hashedNonce != null) {
                optBuilder.setNonce(hashedNonce);
            }

            GetCredentialRequest request = new GetCredentialRequest.Builder()
                    .addCredentialOption(optBuilder.build())
                    .build();

            credentialManager.getCredentialAsync(
                    activity,
                    request,
                    null,
                    ContextCompat.getMainExecutor(activity),
                    new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                        @Override
                        public void onResult(GetCredentialResponse result) {
                            if (resolveGoogleIdTokenResult(result, call)) {
                                return;
                            }
                            JSObject fallback = new JSObject();
                            fallback.put("success", false);
                            fallback.put("fallbackRequired", true);
                            fallback.put("reason", previousReason != null ? previousReason : "Unexpected credential format");
                            call.resolve(fallback);
                        }

                        @Override
                        public void onError(GetCredentialException e) {
                            JSObject out = new JSObject();
                            out.put("success", false);
                            String secondaryErr = e.getMessage() != null ? e.getMessage() : e.getType();
                            boolean genuineCancel = e instanceof GetCredentialCancellationException
                                    && secondaryErr.toLowerCase().contains("cancelled by the user")
                                    && (previousReason == null || !previousReason.contains("error 10"));
                            if (genuineCancel) {
                                out.put("cancelled", true);
                            } else {
                                out.put("fallbackRequired", previousReason == null || !previousReason.contains("error 10"));
                            }
                            out.put("errorType", e.getType());
                            out.put("reason", previousReason != null && !previousReason.isEmpty()
                                    ? previousReason + " | " + secondaryErr
                                    : secondaryErr);
                            call.resolve(out);
                        }
                    }
            );
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("success", false);
            res.put("fallbackRequired", true);
            res.put("reason", previousReason != null ? previousReason : (e.getMessage() != null ? e.getMessage() : "Credential Manager unavailable"));
            call.resolve(res);
        }
    }

    private boolean resolveGoogleIdTokenResult(GetCredentialResponse result, PluginCall call) {
        Credential credential = result.getCredential();
        if (credential instanceof CustomCredential
                && credential.getType().equals(GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL)) {
            try {
                GoogleIdTokenCredential tokenCred = GoogleIdTokenCredential.createFrom(credential.getData());
                JSObject out = new JSObject();
                out.put("success", true);
                out.put("idToken", tokenCred.getIdToken());
                out.put("hasNonce", true);
                call.resolve(out);
                return true;
            } catch (Exception ignored) {}
        }
        return false;
    }

    @PluginMethod
    public void setSystemBars(PluginCall call) {
        String topColor = call.getString("topColor", "#FFFFFF");
        String bottomColor = call.getString("bottomColor", "#FFFFFF");
        boolean darkStatusIcons = call.getBoolean("darkStatusIcons", true);
        boolean darkNavIcons = call.getBoolean("darkNavIcons", true);

        Activity activity = getActivity();
        if (activity instanceof MainActivity) {
            ((MainActivity) activity).updateSystemBars(topColor, bottomColor, darkStatusIcons, darkNavIcons);
        }
        call.resolve();
    }

    @PluginMethod
    public void openInstagram(PluginCall call) {
        String url = call.getString("url", "https://www.instagram.com/railquick/");
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        try {
            Intent appIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            appIntent.setPackage("com.instagram.android");
            appIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (appIntent.resolveActivity(activity.getPackageManager()) != null) {
                activity.startActivity(appIntent);
                call.resolve();
                return;
            }
        } catch (Exception ignored) {}

        try {
            CustomTabsIntent customTabsIntent = new CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .build();
            customTabsIntent.launchUrl(activity, Uri.parse(url));
        } catch (Exception e) {
            try {
                Intent webIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                webIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(webIntent);
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    @PluginMethod
    public void openWhatsApp(PluginCall call) {
        String rawPhone = call.getString("phone", "918882779769");
        String text = call.getString("text", "");
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        String digits = rawPhone.replaceAll("[^0-9]", "");
        if (digits.length() == 10) {
            digits = "91" + digits;
        }
        String encodedText = Uri.encode(text);
        Uri waSchemeUri = Uri.parse("whatsapp://send?phone=" + digits + "&text=" + encodedText);
        Uri waWebUri = Uri.parse("https://wa.me/" + digits + "?text=" + encodedText);

        String[] packages = new String[] { "com.whatsapp", "com.whatsapp.w4b" };
        for (String pkg : packages) {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, waSchemeUri);
                intent.setPackage(pkg);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(activity.getPackageManager()) != null) {
                    activity.startActivity(intent);
                    call.resolve();
                    return;
                }
            } catch (Exception ignored) {}
        }

        try {
            Intent genericWa = new Intent(Intent.ACTION_VIEW, waWebUri);
            genericWa.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(genericWa);
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        Activity activity = getActivity();
        if (activity == null || url.isEmpty()) {
            call.resolve();
            return;
        }
        try {
            CustomTabsIntent customTabsIntent = new CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .setToolbarColor(0xFF0C831F)
                    .build();
            customTabsIntent.launchUrl(activity, Uri.parse(url));
            call.resolve();
            return;
        } catch (Exception ignored) {}

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void shareContent(PluginCall call) {
        String title = call.getString("title", "RailQuick Live Train Status");
        String text = call.getString("text", "");
        Activity activity = getActivity();
        if (activity == null || text.isEmpty()) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                Intent sendIntent = new Intent(Intent.ACTION_SEND);
                sendIntent.setType("text/plain");
                sendIntent.putExtra(Intent.EXTRA_SUBJECT, title);
                sendIntent.putExtra(Intent.EXTRA_TEXT, text);
                Intent chooser = Intent.createChooser(sendIntent, title);
                activity.startActivity(chooser);
            } catch (Exception ignored) {}
        });
        call.resolve();
    }

    @PluginMethod
    public void nativeHttpFetch(PluginCall call) {
        String urlStr = call.getString("url", "");
        String method = call.getString("method", "GET").toUpperCase();
        String bodyStr = call.getString("body", null);
        JSObject headersObj = call.getObject("headers");

        if (urlStr.isEmpty()) {
            call.reject("Missing URL");
            return;
        }

        httpPool.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(7500);
                conn.setReadTimeout(9500);
                conn.setUseCaches(false);
                conn.setDoInput(true);

                if (headersObj != null) {
                    Iterator<String> keys = headersObj.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String val = headersObj.getString(key);
                        if (val != null) {
                            conn.setRequestProperty(key, val);
                        }
                    }
                }

                if (bodyStr != null && !bodyStr.isEmpty()
                        && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method))) {
                    conn.setDoOutput(true);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(bodyStr.getBytes(StandardCharsets.UTF_8));
                    }
                }

                int status = conn.getResponseCode();
                InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                StringBuilder sb = new StringBuilder();
                if (stream != null) {
                    try (BufferedReader br = new BufferedReader(
                            new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                        String line;
                        while ((line = br.readLine()) != null) {
                            sb.append(line).append('\n');
                        }
                    }
                }

                JSObject res = new JSObject();
                res.put("status", status);
                res.put("body", sb.toString().trim());
                res.put("contentType", conn.getContentType() != null ? conn.getContentType() : "application/json");
                call.resolve(res);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Native HTTP error");
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void startSpeechRecognition(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            JSObject res = new JSObject();
            res.put("success", false);
            call.resolve(res);
            return;
        }
        try {
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN");
            intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak item to search...");
            startActivityForResult(call, intent, "onSpeechRecognitionResult");
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("success", false);
            call.resolve(res);
        }
    }

    @ActivityCallback
    private void onSpeechRecognitionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject res = new JSObject();
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            java.util.ArrayList<String> matches =
                    result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (matches != null && !matches.isEmpty() && matches.get(0) != null) {
                res.put("success", true);
                res.put("text", matches.get(0).trim());
                call.resolve(res);
                return;
            }
        }
        res.put("success", false);
        call.resolve(res);
    }

    @PluginMethod
    public void getNativeRailwayConfig(PluginCall call) {
        JSObject res = new JSObject();
        String key = "";
        try {
            key = BuildConfig.RAILKIT_API_KEY != null ? BuildConfig.RAILKIT_API_KEY.trim() : "";
        } catch (Throwable ignored) {}
        res.put("configured", !key.isEmpty());
        res.put("key", key);
        call.resolve(res);
    }

    @PluginMethod
    public void showLocalNotification(PluginCall call) {
        String title = call.getString("title", "RailQuick Update");
        String body = call.getString("body", "");
        int notifId = call.getInt("id", (int) (System.currentTimeMillis() % 100000));
        Activity activity = getActivity();
        Context ctx = activity != null ? activity.getApplicationContext() : getContext();
        if (ctx == null || body == null || body.trim().isEmpty()) {
            call.resolve();
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    if (activity != null && !activity.isFinishing()) {
                        ActivityCompat.requestPermissions(
                                activity,
                                new String[] { Manifest.permission.POST_NOTIFICATIONS },
                                1042
                        );
                    }
                    call.resolve();
                    return;
                }
            }
            String channelId = "railquick_updates";
            NotificationManager nm =
                    (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                call.resolve();
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(
                        channelId,
                        "RailQuick Updates",
                        NotificationManager.IMPORTANCE_HIGH
                );
                ch.setDescription("Live order updates, seat delivery alerts, and RailQuick announcements");
                nm.createNotificationChannel(ch);
            }
            Intent tapIntent = new Intent(ctx, MainActivity.class);
            tapIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(
                    ctx,
                    notifId,
                    tapIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            int smallIcon = ctx.getApplicationInfo().icon != 0
                    ? ctx.getApplicationInfo().icon
                    : android.R.drawable.ic_dialog_info;
            NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, channelId)
                    .setSmallIcon(smallIcon)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setContentIntent(pi);
            nm.notify(notifId, builder.build());
        } catch (Exception ignored) {}
        call.resolve();
    }
}
