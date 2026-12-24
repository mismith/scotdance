//
//  PluginViewController.swift
//  App
//
//  Created by Murray Rowan on 2024-08-05.
//

import UIKit
import Capacitor

class PluginViewController: CAPBridgeViewController {
    private var loading: NSKeyValueObservation?

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(ScotDancePlugin())
        // Capacitor turns the web view's rubber banding off; scrolling should
        // feel like every other iOS app, short pages included.
        webView?.scrollView.bounces = true
        webView?.scrollView.alwaysBounceVertical = true
        // Until the page paints, the app's own background shows, light or
        // dark, not the web view's white. Capacitor does this for the first
        // load only; a reload (iOS restarts the page after a while in the
        // background) would flash white.
        let background = UIColor(named: "SplashBackground") ?? .systemBackground
        webView?.backgroundColor = background
        webView?.scrollView.backgroundColor = background
        // Not once it's loaded: a see-through page has no colour as far as iOS
        // knows, and swiping back shows white where it has no picture of the
        // last page (it only keeps the recent ones).
        loading = webView?.observe(\.isLoading) { webView, _ in
            webView.isOpaque = !webView.isLoading
        }
        // iOS 26 shades and blurs a scroll view's edges under the status
        // bar and home indicator; the page's own bars do that already.
        if #available(iOS 26.0, *) {
            webView?.scrollView.topEdgeEffect.isHidden = true
            webView?.scrollView.bottomEdgeEffect.isHidden = true
        }
    }
}
