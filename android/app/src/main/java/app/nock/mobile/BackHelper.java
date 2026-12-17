package app.nock.mobile;

import android.app.Activity;
import android.window.OnBackInvokedDispatcher;

/** Loaded only on API 33+ so older devices never resolve these classes. */
final class BackHelper {
    private BackHelper() {}

    static void register(Activity activity, Runnable action) {
        activity
                .getOnBackInvokedDispatcher()
                .registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, action::run);
    }
}
