import ExpoModulesCore
import UIKit

public final class T3WorkspaceOrientationSubscriber: ExpoAppDelegateSubscriber {
  private static let hingeWindows = NSHashTable<UIWindow>.weakObjects()
  private static let landscapeLock = NSLock()
  private static var landscapeAllowed = false

  /// A full-screen landscape route (Studio Play) must be allowed before it is presented: UIKit aborts
  /// when a presented screen's orientations share none with the app's.
  static func setLandscapeAllowed(_ allowed: Bool) {
    landscapeLock.lock()
    landscapeAllowed = allowed
    landscapeLock.unlock()
    DispatchQueue.main.async {
      for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
        for window in scene.windows {
          window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        }
      }
    }
  }

  static func allowHingeOrientations(in window: UIWindow) {
    guard !hingeWindows.contains(window) else { return }
    hingeWindows.add(window)
    window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
  }

  public func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
    if UIDevice.current.userInterfaceIdiom == .pad {
      let orientations = Bundle.main.object(forInfoDictionaryKey: "UISupportedInterfaceOrientations~ipad") as? [String] ?? []
      return orientations == ["UIInterfaceOrientationPortrait"] ? .portrait : .all
    }
    Self.landscapeLock.lock()
    let landscapeAllowed = Self.landscapeAllowed
    Self.landscapeLock.unlock()
    if landscapeAllowed { return .allButUpsideDown }
    return window.map { Self.hingeWindows.contains($0) } == true ? .allButUpsideDown : .portrait
  }
}
