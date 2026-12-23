//! Keeps macOS 27's Siri badge out of Lumen's windows.
//!
//! macOS draws the badge at the text cursor of an empty text field. A terminal's own (hidden)
//! text field is always empty, so the badge would stay there and cover the start of the line.
//! Before drawing it, macOS asks the web view `allowsWritingToolsAffordance`. `WebKit` always says
//! yes for such a field, whatever the page or the web view's settings say, so Lumen's web view
//! answers for itself. Apple documents that name for its text fields, not for web views: if a
//! later macOS stops asking, the badge comes back and nothing else changes.
#![allow(unsafe_code)] // The only place in Lumen: overriding a method has no safe form.

use objc2::{
    ffi, msg_send,
    runtime::{AnyClass, AnyObject, Bool, Imp, Sel},
    sel,
};
use tauri::WebviewWindow;

/// Switches the badge off for this window.
///
/// # Errors
/// If the window is already gone.
pub fn switch_off(window: &WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
        // SAFETY: Tauri runs this on the main thread and passes its live `WKWebView`.
        // `class` is a method of every object.
        let class: &AnyClass = unsafe {
            let view: &AnyObject = &*webview.inner().cast();
            msg_send![view, class]
        };
        answer_no(class, sel!(allowsWritingToolsAffordance));
    })
}

extern "C-unwind" fn no(_: &AnyObject, _: Sel) -> Bool {
    Bool::NO
}

/// Makes `class` answer NO to `question`, a method without arguments that returns a `BOOL`.
/// Does nothing where the method doesn't exist (an older macOS), or if `class` itself, and not
/// a parent, defines it.
fn answer_no(class: &AnyClass, question: Sel) {
    let Some(inherited) = class.instance_method(question) else {
        return;
    };
    // SAFETY: `no` has the signature of the method it stands in for, whose type description is
    // passed on, and adding a method to a registered class is allowed at any time.
    unsafe {
        let answer: Imp = std::mem::transmute(no as extern "C-unwind" fn(&AnyObject, Sel) -> Bool);
        let types = ffi::method_getTypeEncoding(inherited);
        ffi::class_addMethod(
            std::ptr::from_ref(class).cast_mut(),
            question,
            answer,
            types,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2::{rc::Retained, runtime::ClassBuilder};

    extern "C-unwind" fn yes(_: &AnyObject, _: Sel) -> Bool {
        Bool::YES
    }

    #[test]
    fn only_the_given_class_answers_no() {
        let object = AnyClass::get(c"NSObject").unwrap();
        let mut parent = ClassBuilder::new(c"LumenTestParent", object).unwrap();
        // SAFETY: `yes` has the signature that the selector is used with below.
        unsafe { parent.add_method(sel!(lumenTest), yes as extern "C-unwind" fn(_, _) -> _) };
        let parent = parent.register();
        let child = ClassBuilder::new(c"LumenTestChild", parent)
            .unwrap()
            .register();
        let ask = |class: &AnyClass| -> bool {
            // SAFETY: a plain object of a class made above, which has this method.
            unsafe {
                let object: Retained<AnyObject> = msg_send![class, new];
                msg_send![&*object, lumenTest]
            }
        };
        assert!(ask(child));

        answer_no(child, sel!(lumenTest));
        assert!(!ask(child));
        assert!(ask(parent));

        answer_no(child, sel!(lumenNoSuchMethod));
        assert!(child.instance_method(sel!(lumenNoSuchMethod)).is_none());
    }
}
