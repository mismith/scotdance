package info.mismith.scotdance;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreatePasswordRequest;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetPasswordOption;
import androidx.credentials.PasswordCredential;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The Android half of the iPhone app's ScotDancePlugin.swift: saved passwords (web/src/lib/savedPassword). */
@CapacitorPlugin(name = "ScotDance")
public class ScotDancePlugin extends Plugin {
    private boolean asking = false;

    // The passwords saved for the app or scotdance.app (assetlinks.json), in
    // Android's own sheet. Nothing shows when there's none. Resolves empty
    // then, and when it's closed.
    @PluginMethod
    public void savedPassword(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (asking) {
                call.resolve();
                return;
            }
            asking = true;
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(new GetPasswordOption())
                .setPreferImmediatelyAvailableCredentials(true)
                .build();
            CredentialManager.create(getContext()).getCredentialAsync(
                getActivity(), request, null, ContextCompat.getMainExecutor(getContext()),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        asking = false;
                        JSObject saved = new JSObject();
                        if (response.getCredential() instanceof PasswordCredential) {
                            PasswordCredential password = (PasswordCredential) response.getCredential();
                            saved.put("email", password.getId());
                            saved.put("password", password.getPassword());
                        }
                        call.resolve(saved);
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        asking = false;
                        call.resolve();
                    }
                }
            );
        });
    }

    // Offers to save one that just worked, or to update the one that's saved.
    @PluginMethod
    public void savePassword(PluginCall call) {
        String email = call.getString("email");
        String password = call.getString("password");
        if (email == null || email.isEmpty() || password == null || password.isEmpty()) {
            call.reject("No password");
            return;
        }
        getActivity().runOnUiThread(() ->
            CredentialManager.create(getContext()).createCredentialAsync(
                getActivity(), new CreatePasswordRequest(email, password), null, ContextCompat.getMainExecutor(getContext()),
                new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                    @Override
                    public void onResult(CreateCredentialResponse response) {
                        call.resolve();
                    }

                    // They'd rather not, or nothing on the phone saves passwords.
                    @Override
                    public void onError(@NonNull CreateCredentialException e) {
                        call.resolve();
                    }
                }
            )
        );
    }
}
