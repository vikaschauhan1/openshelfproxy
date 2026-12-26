# Smart Proxy RPM spec. NOT RUN: rpmbuild is not available on the development machine.
# Used by build-rpm.sh, which stages the same /opt/smart-proxy layout as the .deb and passes:
#   --define "sp_version X.Y.Z" --define "sp_stage /path/to/stage"
Name:           smart-proxy
Version:        %{sp_version}
Release:        1
Summary:        One-click local proxy for the GNOME desktop
License:        MIT; bundles Node.js (MIT) and npm packages under their own licenses
BuildArch:      x86_64
AutoReqProv:    no
Requires:       glib2, dconf, systemd, xdg-utils
Recommends:     libsecret

%global debug_package %{nil}
%global __os_install_post %{nil}
%global _build_id_links none

%description
Runs a loopback-only HTTP/HTTPS proxy with DNS over HTTPS, optional upstream
HTTP or SOCKS5 proxy, and safely backs up, applies and restores the GNOME
system proxy settings. Never decrypts HTTPS or installs certificates.

%prep

%build

%install
mkdir -p %{buildroot}
cp -a %{sp_stage}/. %{buildroot}/

%post
# Start the agent at login for every user. This does not change any proxy setting.
systemctl --global enable smartproxy.service >/dev/null 2>&1 || :
gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor >/dev/null 2>&1 || :
update-desktop-database -q /usr/share/applications >/dev/null 2>&1 || :

%preun
# Stopping the unit runs "smartproxy restore", which puts back the user's previous proxy settings.
for dir in /run/user/*; do
  [ -d "$dir" ] || continue
  uid="$(basename "$dir")"
  case "$uid" in ''|*[!0-9]*) continue ;; esac
  systemctl --machine="${uid}@.host" --user stop smartproxy.service >/dev/null 2>&1 || :
done
if [ "$1" -eq 0 ]; then
  systemctl --global disable smartproxy.service >/dev/null 2>&1 || :
fi

%files
/opt/smart-proxy
/usr/bin/smartproxy
/usr/lib/systemd/user/smartproxy.service
/usr/share/applications/smart-proxy.desktop
/usr/share/icons/hicolor/scalable/apps/smart-proxy.svg
%doc /usr/share/doc/smart-proxy

%changelog
* Sat Dec 26 2026 Smart Proxy <smart-proxy@localhost> - %{sp_version}-1
- See CHANGELOG.md
