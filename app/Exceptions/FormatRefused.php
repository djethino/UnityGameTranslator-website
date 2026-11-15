<?php

namespace App\Exceptions;

use InvalidArgumentException;

/**
 * A file refused at the door because of its FORMAT (App\Support\TranslationFormat): past what this
 * site keeps, or holding more than the format it says it is. The message is a whole sentence, shown
 * as-is by the clients and the web form; `refusedCode` is what the upload API answers beside it
 * (spec/api-v1, RefusedCode), for the machine.
 */
class FormatRefused extends InvalidArgumentException
{
    /** `_engine_version` beyond TranslationFormat::KEEPS. */
    public const NotKept = 'format_not_kept';

    /** The file holds something of the format 2 under a stamp that says less. */
    public const Stamp = 'format_stamp';

    public function __construct(public readonly string $refusedCode, string $words)
    {
        parent::__construct($words);
    }
}
