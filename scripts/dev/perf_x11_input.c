#include <X11/Xlib.h>
#include <X11/Xutil.h>
#include <X11/keysym.h>
#include <X11/extensions/XTest.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static void key(Display *display, KeySym symbol, int pressed) {
  KeyCode code = XKeysymToKeycode(display, symbol);
  if (code != 0) XTestFakeKeyEvent(display, code, pressed, CurrentTime);
}

int main(int argc, char **argv) {
  if (argc < 3) {
    fprintf(stderr, "usage: %s x y [clear] [text]\n", argv[0]);
    return 2;
  }
  Display *display = XOpenDisplay(NULL);
  if (!display) {
    fprintf(stderr, "could not open DISPLAY\n");
    return 1;
  }

  const int x = atoi(argv[1]);
  const int y = atoi(argv[2]);
  XTestFakeMotionEvent(display, DefaultScreen(display), x, y, CurrentTime);
  XFlush(display);
  usleep(120000);
  XTestFakeButtonEvent(display, 1, True, CurrentTime);
  XFlush(display);
  usleep(50000);
  XTestFakeButtonEvent(display, 1, False, CurrentTime);
  XFlush(display);
  usleep(250000);

  int argument = 3;
  if (argument < argc && strcmp(argv[argument], "clear") == 0) {
    key(display, XK_Control_L, True);
    key(display, XK_a, True);
    XFlush(display);
    usleep(30000);
    key(display, XK_a, False);
    key(display, XK_Control_L, False);
    XFlush(display);
    usleep(50000);
    argument += 1;
  }

  if (argument < argc) {
    const char *text = argv[argument];
    for (size_t index = 0; text[index] != '\0'; index += 1) {
      KeySym symbol = XStringToKeysym((char[]){text[index], '\0'});
      key(display, symbol, True);
      XFlush(display);
      usleep(25000);
      key(display, symbol, False);
      XFlush(display);
      usleep(75000);
    }
  }

  XCloseDisplay(display);
  return 0;
}
