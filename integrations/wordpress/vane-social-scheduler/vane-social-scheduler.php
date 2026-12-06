<?php
/**
 * Plugin Name: Vane Social Scheduler
 * Plugin URI: https://vaneapp.dev
 * Description: Write and schedule social posts from your admin with Vane, and cross-post your articles to Telegram, Bluesky, Mastodon and more when you publish.
 * Version: 2.1.0
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * Author: Vane
 * Author URI: https://vaneapp.dev
 * License: GPLv2 or later
 * License URI: https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain: vane-social-scheduler
 */

if (!defined('ABSPATH')) {
    exit;
}

define('VANE_WP_VERSION', '2.1.0');
define('VANE_WP_DIR', plugin_dir_path(__FILE__));
define('VANE_WP_URL', plugin_dir_url(__FILE__));

require_once VANE_WP_DIR . 'includes/api.php';
require_once VANE_WP_DIR . 'includes/settings.php';
require_once VANE_WP_DIR . 'includes/share.php';
require_once VANE_WP_DIR . 'includes/editor.php';
require_once VANE_WP_DIR . 'includes/dashboard.php';
