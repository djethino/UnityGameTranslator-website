<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * An announcement can be written before it is shown, start and end by itself, and dress the site.
 *
 * `published_at` becomes the start: empty on a draft, in the future on a scheduled one.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('announcements', function (Blueprint $table) {
            $table->timestamp('published_at')->nullable()->change();
            // The form accepts 500 characters, the column held 255
            $table->string('link', 500)->nullable()->change();
            $table->boolean('enabled')->default(false)->after('show_banner');
            $table->string('decor', 32)->nullable()->after('enabled');
            $table->boolean('notify')->default(false)->after('decor');
            $table->timestamp('notified_at')->nullable()->after('notify');
        });

        // Until now an announcement was published and sent the moment it was written
        DB::table('announcements')->update([
            'enabled' => true,
            'notify' => true,
            'notified_at' => DB::raw('published_at'),
            'updated_at' => DB::raw('updated_at'),
        ]);
    }

    public function down(): void
    {
        // A draft has no place in the old shape: it would come back as published
        DB::table('announcements')->where('enabled', false)->delete();

        Schema::table('announcements', function (Blueprint $table) {
            $table->dropColumn(['enabled', 'decor', 'notify', 'notified_at']);
        });
    }
};
