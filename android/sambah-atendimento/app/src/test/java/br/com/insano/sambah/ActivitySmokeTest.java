package br.com.insano.sambah;

import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35)
public class ActivitySmokeTest {
    @Test public void android15StartsAtLoginAndSurvivesRecreationWithoutCredentials() {
        try (ActivityController<MainActivity> controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            View root = controller.get().findViewById(android.R.id.content);
            assertNotNull(find(root, "Entrar e ativar alertas"));
            assertEquals(View.VISIBLE, find(root, "Entrar e ativar alertas").getVisibility());
            controller.recreate();
            assertNotNull(find(controller.get().findViewById(android.R.id.content), "Entrar e ativar alertas"));
            assertTrue(new SessionStore(controller.get()).cookie().isEmpty());
        }
    }
    private TextView find(View view, String text) {
        if (view instanceof TextView && ((TextView) view).getText().toString().equals(text)) return (TextView) view;
        if (view instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) {
            TextView found = find(((ViewGroup) view).getChildAt(i), text); if (found != null) return found;
        }
        return null;
    }
}
